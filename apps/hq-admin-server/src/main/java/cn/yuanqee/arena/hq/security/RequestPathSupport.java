package cn.yuanqee.arena.hq.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.util.UriUtils;

import java.nio.charset.StandardCharsets;

/**
 * Normalizes and percent-decodes incoming servlet request paths consistently across
 * RateLimitFilter, TraceIdFilter, BearerTokenAuthenticationFilter, and OnlineVerifyController
 * so percent-encoded ASCII characters (e.g., /%61pi/v1/auth/login) can never bypass filters.
 */
public final class RequestPathSupport {

    private RequestPathSupport() {}

    /**
     * Returns the decoded, context-path-stripped, normalized path within the application
     * (e.g. "/api/v1/auth/login").
     */
    public static String normalizeApplicationPath(HttpServletRequest req) {
        if (req == null) {
            return "";
        }
        String ctx = req.getContextPath();
        String path = null;
        String servletPath = req.getServletPath();
        String pathInfo = req.getPathInfo();

        if (servletPath != null && !servletPath.isBlank()) {
            path = (pathInfo != null && !pathInfo.isBlank()) ? servletPath + pathInfo : servletPath;
        } else {
            String uri = req.getRequestURI();
            if (uri != null) {
                path = stripContextPath(uri, ctx);
            }
        }
        if (path == null || path.isEmpty()) {
            return "";
        }

        // Decode any remaining percent-encoded octets (e.g. MockHttpServletRequest or non-decoded paths)
        if (path.indexOf('%') >= 0) {
            try {
                path = UriUtils.decode(path, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ignored) {
                // Leave malformed percent sequence intact; container / firewall rejects invalid URIs
            }
        }

        // Strip context path again in case context path itself was percent-encoded in raw URI
        path = stripContextPath(path, ctx);

        // Collapse duplicate slashes (e.g. //api//v1/auth/login -> /api/v1/auth/login)
        while (path.contains("//")) {
            path = path.replace("//", "/");
        }

        // Strip trailing slash except for root "/"
        if (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return path;
    }

    /**
     * Extracts the normalized "/api/v1/..." segment from the request, or null if not an API v1 path.
     */
    public static String extractApiV1Path(HttpServletRequest req) {
        String path = normalizeApplicationPath(req);
        if (path.isEmpty()) {
            return null;
        }
        if (path.startsWith("/api/v1/")) {
            return path;
        }
        int idx = path.indexOf("/api/v1/");
        return idx >= 0 ? path.substring(idx) : null;
    }

    private static String stripContextPath(String path, String ctx) {
        if (path == null || ctx == null || ctx.isEmpty() || "/".equals(ctx)) {
            return path;
        }
        if (path.equals(ctx)) {
            return "";
        }
        if (path.startsWith(ctx + "/")) {
            return path.substring(ctx.length());
        }
        return path;
    }
}
