package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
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

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) throws Exception {
        BearerTokenAuthenticationFilter bearerFilter =
                new BearerTokenAuthenticationFilter(cryptoService, redisMiddleware);

        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()
                        // Public API endpoints & school device channel (device HMAC verified inside controller)
                        .requestMatchers(
                                "/api/v1/health",
                                "/api/v1/public-key",
                                "/api/v1/auth/login",
                                "/api/v1/auth/refresh",
                                "/api/v1/online/**"
                        ).permitAll()
                        // OpenAPI / Swagger UI documentation
                        .requestMatchers("/v3/api-docs/**", "/swagger-ui/**", "/swagger-ui.html").permitAll()
                        // Actuator probes public, metrics/prometheus restricted to SUPER_ADMIN & OPS_OPERATOR
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/info").permitAll()
                        .requestMatchers("/actuator/**").hasAnyRole("SUPER_ADMIN", "OPS_OPERATOR")
                        // All other HQ REST APIs require valid Redis-backed Bearer authentication + @PreAuthorize RBAC
                        .requestMatchers("/api/v1/**").authenticated()
                        // SPA frontend assets & client-side routes
                        .anyRequest().permitAll()
                )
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
