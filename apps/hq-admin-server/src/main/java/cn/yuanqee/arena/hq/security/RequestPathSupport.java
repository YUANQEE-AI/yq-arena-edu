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
     * Only strips raw-URI matrix parameters (;...) and runs single percent-decoding when falling back
     * to req.getRequestURI(); servletPath/pathInfo are already decoded once by the servlet container.
     */
    public static String normalizeApplicationPath(HttpServletRequest req) {
        if (req == null) {
            return "";
        }
        String ctx = req.getContextPath();
        String servletPath = req.getServletPath();
        String pathInfo = req.getPathInfo();
        boolean hasServletPath = servletPath != null && !servletPath.isBlank();
        boolean hasPathInfo = pathInfo != null && !pathInfo.isBlank();

        String path;
        boolean fromRawUri = false;
        if (hasServletPath || hasPathInfo) {
            path = (hasServletPath ? servletPath : "") + (hasPathInfo ? pathInfo : "");
        } else {
            fromRawUri = true;
            String uri = req.getRequestURI();
            if (uri == null || uri.isEmpty()) {
                return "";
            }
            int qIdx = uri.indexOf('?');
            path = qIdx >= 0 ? uri.substring(0, qIdx) : uri;
        }
        if (path.isEmpty()) {
            return "";
        }

        if (fromRawUri) {
            // Strip RFC 3986 path/matrix parameters (e.g. /api;v=1/v1/auth/login;jsessionid=xyz) BEFORE decoding
            // so literal percent-encoded semicolons (%3B) remain intact while raw matrix parameters are removed.
            if (path.indexOf(';') >= 0) {
                path = path.replaceAll(";[^/]*", "");
            }
            // Decode percent-encoded octets ONCE only on raw requestURI (never double-decode servletPath/pathInfo)
            if (path.indexOf('%') >= 0) {
                try {
                    path = UriUtils.decode(path, StandardCharsets.UTF_8);
                } catch (IllegalArgumentException ignored) {
                    // Leave malformed percent sequence intact; container / firewall rejects invalid URIs
                }
            }
            while (path.contains("//")) {
                path = path.replace("//", "/");
            }
            path = stripContextPath(path, ctx);
        } else {
            // Collapse duplicate slashes (e.g. //api//v1/auth/login -> /api/v1/auth/login)
            while (path.contains("//")) {
                path = path.replace("//", "/");
            }
        }

        // Strip trailing slash except for root "/"
        if (path.length() > 1 && path.endsWith("/")) {
            path = path.substring(0, path.length() - 1);
        }
        return path;
    }

    /**
     * Extracts the normalized "/api/v1/..." path strictly from the application root prefix,
     * or null if the path does not start with "/api/v1/" (never falls back to substring matching).
     */
    public static String extractApiV1Path(HttpServletRequest req) {
        String path = normalizeApplicationPath(req);
        if (path.startsWith("/api/v1/")) {
            return path;
        }
        return null;
    }

    private static String stripContextPath(String path, String ctx) {
        if (path == null || ctx == null || ctx.isEmpty() || "/".equals(ctx)) {
            return path;
        }
        String normCtx = ctx.endsWith("/") ? ctx.substring(0, ctx.length() - 1) : ctx;
        if (normCtx.isEmpty()) {
            return path;
        }
        if (path.equals(normCtx)) {
            return "";
        }
        if (path.startsWith(normCtx + "/")) {
            return path.substring(normCtx.length());
        }
        return path;
    }
}
