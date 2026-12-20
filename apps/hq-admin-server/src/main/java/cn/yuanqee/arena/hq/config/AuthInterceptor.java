package cn.yuanqee.arena.hq.config;

import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.Map;
import java.util.Optional;

@Component
public class AuthInterceptor implements HandlerInterceptor {

    public static final String ATTR_CLAIMS = "yq.hq.claims";
    public static final String ATTR_TOKEN = "yq.hq.token";

    private final CryptoService cryptoService;
    private final RedisMiddlewareService redisMiddleware;
    private final ObjectMapper objectMapper;

    public AuthInterceptor(
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware,
            ObjectMapper objectMapper
    ) {
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
        this.objectMapper = objectMapper;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        String token = extractToken(request);
        Optional<CryptoService.TokenClaims> claims = cryptoService.verifyToken(token);
        if (claims.isEmpty() || !redisMiddleware.isSessionActive(token)) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write(objectMapper.writeValueAsString(
                    Map.of("ok", false, "code", "UNAUTHORIZED", "message", "登录状态已失效或已退出，请重新登录总部管理后台")
            ));
            return false;
        }
        request.setAttribute(ATTR_CLAIMS, claims.get());
        request.setAttribute(ATTR_TOKEN, token);
        return true;
    }

    private String extractToken(HttpServletRequest request) {
        String auth = request.getHeader("Authorization");
        if (auth != null && auth.startsWith("Bearer ")) {
            return auth.substring(7).trim();
        }
        String qToken = request.getParameter("token");
        if (qToken != null && !qToken.isBlank()) {
            return qToken.trim();
        }
        return null;
    }
}
