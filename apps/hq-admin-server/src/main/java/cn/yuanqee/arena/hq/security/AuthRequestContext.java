package cn.yuanqee.arena.hq.security;

import cn.yuanqee.arena.hq.service.CryptoService;
import jakarta.servlet.http.HttpServletRequest;

/**
 * Shared request attribute keys and typed accessors populated by BearerTokenAuthenticationFilter.
 */
public final class AuthRequestContext {

    public static final String ATTR_CLAIMS = "yq.hq.claims";
    public static final String ATTR_TOKEN = "yq.hq.token";

    private AuthRequestContext() {}

    public static CryptoService.TokenClaims currentClaims(HttpServletRequest req) {
        return req != null ? (CryptoService.TokenClaims) req.getAttribute(ATTR_CLAIMS) : null;
    }

    public static String currentToken(HttpServletRequest req) {
        return req != null ? (String) req.getAttribute(ATTR_TOKEN) : null;
    }
}
