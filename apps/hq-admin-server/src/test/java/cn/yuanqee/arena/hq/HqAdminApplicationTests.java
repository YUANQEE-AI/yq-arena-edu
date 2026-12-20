package cn.yuanqee.arena.hq;

import cn.yuanqee.arena.hq.crypto.DbEncryptionEngine;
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
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class HqAdminApplicationTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void fullEncryptedDatabaseAndCloudControlLifecycle() throws Exception {
        // 1. Health endpoint
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.service").value("yq-hq-admin-server"));

        // 2. Verify raw database columns are strictly AES-256-GCM ciphertext (ZERO plaintext!)
        List<Map<String, Object>> rawOrgs = jdbcTemplate.queryForList(
                "SELECT org_code, school_name, server_serial, contact_phone FROM hq_organizations"
        );
        assertThat(rawOrgs).isNotEmpty();
        for (Map<String, Object> row : rawOrgs) {
            String rawSchool = String.valueOf(row.get("school_name"));
            String rawSerial = String.valueOf(row.get("server_serial"));
            assertThat(rawSchool).startsWith(DbEncryptionEngine.CIPHER_PREFIX);
            assertThat(rawSchool).doesNotContain("小学").doesNotContain("中学");
            assertThat(rawSerial).startsWith(DbEncryptionEngine.CIPHER_PREFIX);
            assertThat(rawSerial).doesNotContain("YQSRV");
        }

        List<Map<String, Object>> rawAdmins = jdbcTemplate.queryForList("SELECT username, display_name FROM hq_admin_users");
        assertThat(rawAdmins).isNotEmpty();
        for (Map<String, Object> row : rawAdmins) {
            assertThat(String.valueOf(row.get("username"))).startsWith(DbEncryptionEngine.CIPHER_PREFIX).doesNotContain("admin");
        }

        // Verify signing private key is stored encrypted as BYTEA in hq_encrypted_files (no plaintext PEM bytes!)
        byte[] rawPrivBlob = jdbcTemplate.queryForObject(
                "SELECT encrypted_blob FROM hq_encrypted_files WHERE file_id = 'FILE-KEY-SIGNING-PRIV'",
                byte[].class
        );
        assertThat(rawPrivBlob).isNotNull();
        String blobStr = new String(rawPrivBlob, StandardCharsets.ISO_8859_1);
        assertThat(blobStr).startsWith("YQEF01").doesNotContain("BEGIN PRIVATE KEY");

        // 3. Login HQ Admin via blind-indexed encrypted username
        MvcResult loginRes = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"admin123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn();
        String token = objectMapper.readTree(loginRes.getResponse().getContentAsString()).path("token").asText();

        // 4. Create new organization & verify raw PG row is encrypted
        MvcResult createOrgRes = mockMvc.perform(post("/api/v1/orgs")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "school_name": "珠海香洲云控测试实验校",
                                  "region": "广东省珠海市香洲区",
                                  "venue_name": "具身智能 1 号机房",
                                  "server_serial": "YQSRV-CTRL-9901",
                                  "contact_name": "王主任",
                                  "contact_phone": "13800138000"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.organization.server_serial").value("YQSRV-CTRL-9901"))
                .andReturn();
        String orgId = objectMapper.readTree(createOrgRes.getResponse().getContentAsString())
                .path("organization").path("org_id").asText();

        String rawCreatedSchool = jdbcTemplate.queryForObject(
                "SELECT school_name FROM hq_organizations WHERE org_id = ?", String.class, orgId
        );
        assertThat(rawCreatedSchool).startsWith(DbEncryptionEngine.CIPHER_PREFIX).doesNotContain("云控测试实验校");

        // 5. Issue license & confirm encrypted vault file created
        MvcResult licRes = mockMvc.perform(post("/api/v1/licenses")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "license_type": "subscription",
                                  "student_seats": 45,
                                  "teacher_accounts": 6,
                                  "pack_ids": ["base_v2", "secondary_virtual_lab"],
                                  "service_start_date": "2026-12-01",
                                  "service_end_date": "2027-12-01",
                                  "expire_at": "2027-12-01"
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.license.sku").value("EDU-S1"))
                .andReturn();
        String licenseId = objectMapper.readTree(licRes.getResponse().getContentAsString())
                .path("license").path("license_id").asText();

        // 6. Dispatch cloud remote control commands: PUSH_ANNOUNCEMENT, SET_LOCKDOWN, PUSH_LICENSE
        mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "command_type": "PUSH_ANNOUNCEMENT",
                                  "payload": { "message": "本周五 18:00 进行例行课程库升级" }
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dispatched_count").value(1));

        MvcResult lockCmdRes = mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "command_type": "SET_LOCKDOWN",
                                  "payload": { "reason": "测试远程锁定校端服务" }
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk())
                .andReturn();
        String lockCmdId = objectMapper.readTree(lockCmdRes.getResponse().getContentAsString())
                .path("commands").get(0).path("command_id").asText();

        mockMvc.perform(post("/api/v1/control/commands")
                        .header("Authorization", "Bearer " + token)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "org_id": "%s",
                                  "command_type": "PUSH_LICENSE"
                                }
                                """.formatted(orgId)))
                .andExpect(status().isOk());

        // 7. School node polls heartbeat -> receives cloud_policy + pending_commands with signed_license_json
        MvcResult hbRes = mockMvc.perform(post("/api/v1/online/heartbeat")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-CTRL-9901\",\"client_version\":\"2.1.0\",\"online_seats\":12}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.registered").value(true))
                .andExpect(jsonPath("$.cloud_policy.locked").value(true))
                .andExpect(jsonPath("$.cloud_policy.announcement").value("本周五 18:00 进行例行课程库升级"))
                .andExpect(jsonPath("$.pending_commands.length()").value(3))
                .andReturn();
        JsonNode hbJson = objectMapper.readTree(hbRes.getResponse().getContentAsString());
        assertThat(hbJson.path("pending_commands").get(2).path("payload").path("signed_license_json").asText())
                .contains(licenseId);

        // 8. School node acknowledges lockdown command -> status becomes acked
        mockMvc.perform(post("/api/v1/online/commands/" + lockCmdId + "/ack")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"server_serial\":\"YQSRV-CTRL-9901\",\"status\":\"acked\",\"message\":\"已锁定校端新开课入口\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("acked"));

        // 9. Vault + Redis middleware telemetry & private key 403 guard
        mockMvc.perform(get("/api/v1/vault/status")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.disk_plaintext_files").value(0))
                .andExpect(jsonPath("$.signing_key_files").value(2))
                .andExpect(jsonPath("$.redis.channel").value("yq:hq:channel:control"))
                .andExpect(jsonPath("$.redis.pubsub_published").value(4));

        mockMvc.perform(post("/api/v1/vault/redis/flush-cache")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        mockMvc.perform(get("/api/v1/vault/files/FILE-KEY-SIGNING-PRIV/download")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isForbidden());

        // 10. Instant session revocation via /auth/logout (Redis middleware)
        mockMvc.perform(post("/api/v1/auth/logout")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + token))
                .andExpect(status().isUnauthorized());
    }
}
