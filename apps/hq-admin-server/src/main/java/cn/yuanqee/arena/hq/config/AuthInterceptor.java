package cn.yuanqee.arena.hq.config;

/**
 * Shared request attribute keys populated by Spring Security BearerTokenAuthenticationFilter.
 */
public final class AuthInterceptor {

    public static final String ATTR_CLAIMS = "yq.hq.claims";
    public static final String ATTR_TOKEN = "yq.hq.token";

    private AuthInterceptor() {}
}
