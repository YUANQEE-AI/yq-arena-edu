package cn.yuanqee.arena.hq.config;

import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Contact;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI hqOpenAPI(@Value("${yq.hq.version:3.0.0}") String version) {
        final String schemeName = "bearerAuth";
        return new OpenAPI()
                .info(new Info()
                        .title("YQ Arena OS 教育版 · 总部多单位云端授权与远程控制 API")
                        .version(version)
                        .description("企业级多单位正版授权签发、计次点卡池、课程包分发、云端远程控制、四级 RBAC 权限及非明文加密存储接口文档")
                        .contact(new Contact().name("YuanQee.AI 珠海元企科技有限公司")))
                .addSecurityItem(new SecurityRequirement().addList(schemeName))
                .components(new Components().addSecuritySchemes(schemeName,
                        new SecurityScheme()
                                .name(schemeName)
                                .type(SecurityScheme.Type.HTTP)
                                .scheme("bearer")
                                .bearerFormat("HMAC-Token")));
    }
}
