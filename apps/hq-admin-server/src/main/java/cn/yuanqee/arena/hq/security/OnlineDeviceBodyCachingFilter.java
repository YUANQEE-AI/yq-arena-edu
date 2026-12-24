package cn.yuanqee.arena.hq.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Caches exact raw HTTP request body bytes (up to 1 MiB) for /api/v1/online/** write endpoints
 * so DeviceHeartbeatService can verify X-YQ-Body-SHA256 against the exact wire payload bytes.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 6)
public class OnlineDeviceBodyCachingFilter extends OncePerRequestFilter {

    public static final String ATTR_RAW_BODY_BYTES = "yq.hq.rawBodyBytes";
    public static final int MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

    private final ObjectMapper objectMapper;

    public OnlineDeviceBodyCachingFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String method = request.getMethod();
        if (!"POST".equalsIgnoreCase(method)
                && !"PUT".equalsIgnoreCase(method)
                && !"PATCH".equalsIgnoreCase(method)) {
            filterChain.doFilter(request, response);
            return;
        }

        String apiPath = RequestPathSupport.extractApiV1Path(request);
        if (apiPath == null || !apiPath.startsWith("/api/v1/online/")) {
            filterChain.doFilter(request, response);
            return;
        }

        // O(1) fast-reject when declared Content-Length already exceeds MAX_BODY_BYTES before reading stream bytes
        long contentLength = request.getContentLengthLong();
        if (contentLength > MAX_BODY_BYTES) {
            writePayloadTooLarge(request, response);
            return;
        }

        byte[] cached = readBoundedBytes(request.getInputStream(), MAX_BODY_BYTES);
        if (cached == null) {
            writePayloadTooLarge(request, response);
            return;
        }

        request.setAttribute(ATTR_RAW_BODY_BYTES, cached);
        filterChain.doFilter(new CachedBodyHttpServletRequest(request, cached), response);
    }

    private void writePayloadTooLarge(HttpServletRequest request, HttpServletResponse response) throws IOException {
        response.setStatus(HttpStatus.PAYLOAD_TOO_LARGE.value());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE + ";charset=UTF-8");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", false);
        body.put("code", "PAYLOAD_TOO_LARGE");
        body.put("message", "校端请求体体积超过上限（1 MiB）");
        body.put("trace_id", TraceIdFilter.currentTraceId(request));
        body.put("timestamp", Instant.now().toString());
        response.getWriter().write(objectMapper.writeValueAsString(body));
    }

    private static byte[] readBoundedBytes(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int total = 0;
        int n;
        while ((n = in.read(buf)) != -1) {
            total += n;
            if (total > maxBytes) {
                return null;
            }
            out.write(buf, 0, n);
        }
        return out.toByteArray();
    }

    private static final class CachedBodyHttpServletRequest extends HttpServletRequestWrapper {
        private final byte[] body;

        CachedBodyHttpServletRequest(HttpServletRequest request, byte[] body) {
            super(request);
            this.body = body;
        }

        @Override
        public ServletInputStream getInputStream() {
            ByteArrayInputStream bais = new ByteArrayInputStream(body);
            return new ServletInputStream() {
                @Override
                public int read() {
                    return bais.read();
                }

                @Override
                public int read(byte[] b, int off, int len) {
                    return bais.read(b, off, len);
                }

                @Override
                public boolean isFinished() {
                    return bais.available() == 0;
                }

                @Override
                public boolean isReady() {
                    return true;
                }

                @Override
                public void setReadListener(ReadListener readListener) {
                    // Synchronous stream
                }
            };
        }

        @Override
        public BufferedReader getReader() {
            String enc = getCharacterEncoding();
            Charset cs = StandardCharsets.UTF_8;
            if (enc != null && !enc.isBlank()) {
                try {
                    cs = Charset.forName(enc);
                } catch (Exception ignored) {
                    cs = StandardCharsets.UTF_8;
                }
            }
            return new BufferedReader(new InputStreamReader(getInputStream(), cs));
        }

        @Override
        public int getContentLength() {
            return body.length;
        }

        @Override
        public long getContentLengthLong() {
            return body.length;
        }
    }
}
