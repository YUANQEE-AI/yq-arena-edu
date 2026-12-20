package cn.yuanqee.arena.hq.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.UUID;

/**
 * Binds a correlation TraceId to SLF4J MDC and X-Trace-Id HTTP response header on every request.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TraceIdFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(TraceIdFilter.class);
    public static final String MDC_KEY = "traceId";
    public static final String HEADER_NAME = "X-Trace-Id";
    public static final String ATTR_TRACE_ID = "yq.hq.traceId";

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String incoming = request.getHeader(HEADER_NAME);
        if (incoming == null || incoming.isBlank()) {
            incoming = request.getHeader("X-Request-Id");
        }
        String traceId = (incoming != null && incoming.trim().matches("[A-Za-z0-9_-]{6,64}"))
                ? incoming.trim()
                : UUID.randomUUID().toString().replace("-", "").substring(0, 16);

        MDC.put(MDC_KEY, traceId);
        request.setAttribute(ATTR_TRACE_ID, traceId);
        response.setHeader(HEADER_NAME, traceId);

        long startMs = System.currentTimeMillis();
        try {
            filterChain.doFilter(request, response);
        } finally {
            String uri = request.getRequestURI();
            if (uri != null && uri.contains("/api/v1/")) {
                long costMs = System.currentTimeMillis() - startMs;
                log.info("HTTP {} {} -> {} ({}ms)", request.getMethod(), uri, response.getStatus(), costMs);
            }
            MDC.clear();
        }
    }

    public static String currentTraceId(HttpServletRequest req) {
        Object attr = req != null ? req.getAttribute(ATTR_TRACE_ID) : null;
        if (attr != null) return String.valueOf(attr);
        String mdc = MDC.get(MDC_KEY);
        return mdc != null ? mdc : "no-trace";
    }
}
