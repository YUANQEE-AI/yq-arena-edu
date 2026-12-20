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
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;

/**
 * Binds a correlation TraceId to SLF4J MDC and X-Trace-Id HTTP response header on every request,
 * and collects lightweight lock-free HTTP traffic telemetry for the monitoring command center.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class TraceIdFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(TraceIdFilter.class);
    public static final String MDC_KEY = "traceId";
    public static final String HEADER_NAME = "X-Trace-Id";
    public static final String ATTR_TRACE_ID = "yq.hq.traceId";

    private final LongAdder totalApiRequests = new LongAdder();
    private final LongAdder status2xx = new LongAdder();
    private final LongAdder status4xx = new LongAdder();
    private final LongAdder status5xx = new LongAdder();
    private final LongAdder totalLatencyMs = new LongAdder();
    private final AtomicLong maxLatencyMs = new AtomicLong(0);
    private final ConcurrentLinkedDeque<Long> recentTimestamps = new ConcurrentLinkedDeque<>();
    private final ConcurrentLinkedDeque<Map<String, Object>> recentRequests = new ConcurrentLinkedDeque<>();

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
                long costMs = Math.max(0, System.currentTimeMillis() - startMs);
                int status = response.getStatus();
                boolean isMonitorPoll = uri.endsWith("/api/v1/monitor/snapshot");
                recordTraffic(request.getMethod(), uri, status, costMs, traceId, isMonitorPoll);
                if (!isMonitorPoll) {
                    log.info("HTTP {} {} -> {} ({}ms)", request.getMethod(), uri, status, costMs);
                }
            }
            MDC.clear();
        }
    }

    private void recordTraffic(String method, String uri, int status, long costMs, String traceId, boolean isMonitorPoll) {
        totalApiRequests.increment();
        if (status >= 500) status5xx.increment();
        else if (status >= 400) status4xx.increment();
        else status2xx.increment();

        totalLatencyMs.add(costMs);
        maxLatencyMs.accumulateAndGet(costMs, Math::max);

        long nowMs = System.currentTimeMillis();
        recentTimestamps.addLast(nowMs);
        long cutoff = nowMs - 60_000L;
        while (!recentTimestamps.isEmpty()) {
            Long head = recentTimestamps.peekFirst();
            if (head == null || head >= cutoff) break;
            recentTimestamps.pollFirst();
        }
        while (recentTimestamps.size() > 5000) {
            recentTimestamps.pollFirst();
        }

        if (!isMonitorPoll) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("method", method);
            item.put("path", uri);
            item.put("status", status);
            item.put("cost_ms", costMs);
            item.put("trace_id", traceId);
            item.put("ts", Instant.now().toString());
            recentRequests.addFirst(item);
            while (recentRequests.size() > 15) {
                recentRequests.pollLast();
            }
        }
    }

    public Map<String, Object> getTrafficSnapshot() {
        long nowMs = System.currentTimeMillis();
        long cutoff = nowMs - 60_000L;
        while (!recentTimestamps.isEmpty()) {
            Long head = recentTimestamps.peekFirst();
            if (head == null || head >= cutoff) break;
            recentTimestamps.pollFirst();
        }
        long total = totalApiRequests.sum();
        long s2 = status2xx.sum();
        long s4 = status4xx.sum();
        long s5 = status5xx.sum();
        double avgMs = total > 0 ? Math.round(((double) totalLatencyMs.sum() / total) * 10.0) / 10.0 : 0.0;
        double errRatePct = total > 0 ? Math.round(((double) s5 / total) * 1000.0) / 10.0 : 0.0;

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("total_requests", total);
        m.put("status_2xx", s2);
        m.put("status_4xx", s4);
        m.put("status_5xx", s5);
        m.put("avg_latency_ms", avgMs);
        m.put("max_latency_ms", maxLatencyMs.get());
        m.put("req_per_min", recentTimestamps.size());
        m.put("error_rate_pct", errRatePct);
        m.put("recent_requests", new ArrayList<>(recentRequests));
        return m;
    }

    public static String currentTraceId(HttpServletRequest req) {
        Object attr = req != null ? req.getAttribute(ATTR_TRACE_ID) : null;
        if (attr != null) return String.valueOf(attr);
        String mdc = MDC.get(MDC_KEY);
        return mdc != null ? mdc : "no-trace";
    }
}
