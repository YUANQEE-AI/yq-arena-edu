package cn.yuanqee.arena.hq.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.Arrays;

@Configuration
public class WebMvcConfig implements WebMvcConfigurer {

    private final String[] allowedOrigins;

    public WebMvcConfig(
            @Value("${yq.hq.security.cors-allowed-origins:https://edu.arena.yuanqee.cn,http://127.0.0.1:5173,http://localhost:5173}")
            String allowedOriginsCsv
    ) {
        this.allowedOrigins = Arrays.stream(allowedOriginsCsv.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        if (allowedOrigins.length == 0) {
            return;
        }
        registry.addMapping("/api/**")
                .allowedOriginPatterns(allowedOrigins)
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("Authorization", "Content-Type", "Idempotency-Key", "X-Trace-Id", "X-Request-Id",
                        "traceparent", "tracestate", "X-YQ-Timestamp", "X-YQ-Nonce", "X-YQ-Signature", "X-YQ-Body-SHA256")
                .exposedHeaders("X-Trace-Id", "X-Span-Id", "traceparent", "Content-Disposition",
                        "X-Rate-Limit-Remaining", "X-Rate-Limit-Policy", "Retry-After")
                .maxAge(3600);
    }
}
