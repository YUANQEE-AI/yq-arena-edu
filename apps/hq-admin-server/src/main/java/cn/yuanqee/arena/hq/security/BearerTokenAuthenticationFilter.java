package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.config.AuthInterceptor;
import cn.yuanqee.arena.hq.service.CryptoService;
import cn.yuanqee.arena.hq.service.RedisMiddlewareService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;
import java.util.Optional;

/**
 * Stateless Spring Security 6 Bearer token authentication filter backed by HMAC verification + Redis session store.
 */
public class BearerTokenAuthenticationFilter extends OncePerRequestFilter {

    private final CryptoService cryptoService;
    private final RedisMiddlewareService redisMiddleware;

    public BearerTokenAuthenticationFilter(
            CryptoService cryptoService,
            RedisMiddlewareService redisMiddleware
    ) {
        this.cryptoService = cryptoService;
        this.redisMiddleware = redisMiddleware;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String token = extractToken(request);
        if (token != null && SecurityContextHolder.getContext().getAuthentication() == null) {
            Optional<CryptoService.TokenClaims> claimsOpt = cryptoService.verifyToken(token);
            if (claimsOpt.isPresent() && redisMiddleware.isSessionActive(token)) {
                CryptoService.TokenClaims claims = claimsOpt.get();
                String authority = HqRole.authorityOf(claims.role());
                UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                        claims,
                        token,
                        List.of(new SimpleGrantedAuthority(authority))
                );
                SecurityContextHolder.getContext().setAuthentication(auth);
                request.setAttribute(AuthInterceptor.ATTR_CLAIMS, claims);
                request.setAttribute(AuthInterceptor.ATTR_TOKEN, token);
            }
        }
        filterChain.doFilter(request, response);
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
