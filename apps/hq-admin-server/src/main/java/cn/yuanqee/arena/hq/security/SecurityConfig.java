package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.repository.HqAdminUserRepository;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import cn.yuanqee.arena.hq.tenant.repository.TenantRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    private static final String CSP_POLICY =
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                    + "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
                    + "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            HqAdminUserRepository adminUserRepository,
            TenantRepository tenantRepository,
            ObjectMapper objectMapper,
            @Value("${yq.hq.security.openapi-public:false}") boolean openapiPublic
    ) throws Exception {
        BearerTokenAuthenticationFilter bearerFilter =
                new BearerTokenAuthenticationFilter(cryptoService, redisMiddleware, adminUserRepository, tenantRepository, objectMapper);

        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers
                        .contentTypeOptions(Customizer.withDefaults())
                        .frameOptions(frame -> frame.deny())
                        .referrerPolicy(ref -> ref.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN))
                        .permissionsPolicyHeader(pp -> pp.policy("camera=(), microphone=(), geolocation=()"))
                        .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true).maxAgeInSeconds(31536000))
                        .contentSecurityPolicy(csp -> csp.policyDirectives(CSP_POLICY))
                )
                .authorizeHttpRequests(auth -> {
                    auth.dispatcherTypeMatchers(DispatcherType.ERROR).permitAll()
                            .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                            // Public API endpoints, school device channel & cryptographically verified payment webhooks
                            .requestMatchers(
                                    "/api/v1/health",
                                    "/api/v1/public-key",
                                    "/api/v1/auth/login",
                                    "/api/v1/auth/refresh",
                                    "/api/v1/auth/logout",
                                    "/api/v1/online/**",
                                    "/api/v1/payments/webhooks/**",
                                    "/api/v1/public/checkout/**"
                            ).permitAll();
                    // OpenAPI / Swagger UI documentation (restricted by default in production, including .yaml)
                    if (openapiPublic) {
                        auth.requestMatchers("/v3/api-docs", "/v3/api-docs.yaml", "/v3/api-docs/**",
                                "/swagger-ui/**", "/swagger-ui.html").permitAll();
                    } else {
                        auth.requestMatchers("/v3/api-docs", "/v3/api-docs.yaml", "/v3/api-docs/**",
                                "/swagger-ui/**", "/swagger-ui.html")
                                .hasAnyRole("SUPER_ADMIN", "OPS_OPERATOR");
                    }
                    // Actuator probes public, metrics/prometheus restricted to SUPER_ADMIN & OPS_OPERATOR
                    auth.requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/info").permitAll()
                            .requestMatchers("/actuator/**").hasAnyRole("SUPER_ADMIN", "OPS_OPERATOR")
                            // Explicit static SPA asset allowlist
                            .requestMatchers(HttpMethod.GET,
                                    "/", "/index.html", "/assets/**", "/pay", "/pay/**",
                                    "/*.png", "/*.ico", "/*.svg", "/*.webp", "/favicon.ico"
                            ).permitAll()
                            .requestMatchers(HttpMethod.HEAD,
                                    "/", "/index.html", "/assets/**", "/pay", "/pay/**",
                                    "/*.png", "/*.ico", "/*.svg", "/*.webp", "/favicon.ico"
                            ).permitAll()
                            // All other HQ REST APIs and unmatched paths require valid authentication (default-deny)
                            .requestMatchers("/api/v1/**").authenticated()
                            .anyRequest().authenticated();
                })
                .addFilterBefore(bearerFilter, UsernamePasswordAuthenticationFilter.class)
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((req, res, authEx) -> {
                            res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");
                            Map<String, Object> body = new LinkedHashMap<>();
                            body.put("ok", false);
                            body.put("code", "UNAUTHORIZED");
                            body.put("message", "登录状态已失效或已退出，请重新登录总部管理后台");
                            body.put("trace_id", TraceIdFilter.currentTraceId(req));
                            body.put("timestamp", Instant.now().toString());
                            res.getWriter().write(objectMapper.writeValueAsString(body));
                        })
                        .accessDeniedHandler((req, res, accessEx) -> {
                            res.setStatus(HttpServletResponse.SC_FORBIDDEN);
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");
                            Map<String, Object> body = new LinkedHashMap<>();
                            body.put("ok", false);
                            body.put("code", "FORBIDDEN");
                            body.put("message", "当前账号角色权限不足，无法执行此操作");
                            body.put("trace_id", TraceIdFilter.currentTraceId(req));
                            body.put("timestamp", Instant.now().toString());
                            res.getWriter().write(objectMapper.writeValueAsString(body));
                        })
                );

        return http.build();
    }
}
