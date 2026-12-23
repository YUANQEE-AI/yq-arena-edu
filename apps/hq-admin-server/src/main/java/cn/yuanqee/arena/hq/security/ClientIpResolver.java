package cn.yuanqee.arena.hq.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.List;

/**
 * Trusted-proxy-aware client IP resolver.
 * Never trusts client-spoofable X-Real-IP / X-Forwarded-For headers unless the direct socket peer
 * (request.getRemoteAddr()) belongs to the configured trusted proxy allowlist.
 */
@Component
public class ClientIpResolver {

    private final List<String> trustedExact = new ArrayList<>();
    private final List<String> trustedPrefixes = new ArrayList<>();

    public ClientIpResolver(
            @Value("${yq.hq.security.trusted-proxies:127.0.0.1,::1,0:0:0:0:0:0:0:1,10.,172.16.,172.17.,172.18.,172.19.,172.20.,172.21.,172.22.,172.23.,172.24.,172.25.,172.26.,172.27.,172.28.,172.29.,172.30.,172.31.,192.168.}")
            String trustedProxiesCsv
    ) {
        if (trustedProxiesCsv != null) {
            for (String raw : trustedProxiesCsv.split(",")) {
                String item = raw.trim();
                if (item.isEmpty()) continue;
                if (item.endsWith(".") || item.endsWith(":")) {
                    trustedPrefixes.add(item);
                } else {
                    trustedExact.add(item);
                }
            }
        }
    }

    public String resolve(HttpServletRequest req) {
        if (req == null) return "unknown";
        String remoteAddr = normalizeIp(req.getRemoteAddr());
        if (remoteAddr.isEmpty()) {
            return "127.0.0.1";
        }
        if (!isTrustedProxy(remoteAddr)) {
            // Direct untrusted client: ignore X-Real-IP / X-Forwarded-For to prevent rate-limit spoofing
            return remoteAddr;
        }

        // Behind a trusted reverse proxy (e.g. Nginx on loopback or Docker ingress):
        // Prefer X-Real-IP set by Nginx ($remote_addr), otherwise walk X-Forwarded-For from right to left
        // picking the first non-proxy hop (cannot be forged by the upstream client).
        String realIp = normalizeIp(req.getHeader("X-Real-IP"));
        if (!realIp.isEmpty() && isPlausibleIp(realIp)) {
            return realIp;
        }
        String xff = req.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            String[] hops = xff.split(",");
            for (int i = hops.length - 1; i >= 0; i--) {
                String hop = normalizeIp(hops[i]);
                if (!hop.isEmpty() && isPlausibleIp(hop) && !isTrustedProxy(hop)) {
                    return hop;
                }
            }
            String first = normalizeIp(hops[0]);
            if (!first.isEmpty() && isPlausibleIp(first)) {
                return first;
            }
        }
        return remoteAddr;
    }

    public boolean isTrustedProxy(String ip) {
        if (ip == null || ip.isBlank()) return false;
        if (trustedExact.contains(ip)) return true;
        for (String prefix : trustedPrefixes) {
            if (ip.startsWith(prefix)) return true;
        }
        return false;
    }

    private static String normalizeIp(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.startsWith("[") && s.endsWith("]")) {
            s = s.substring(1, s.length() - 1);
        }
        return s;
    }

    private static boolean isPlausibleIp(String ip) {
        return ip.length() <= 64 && ip.matches("[0-9a-fA-F.:]+");
    }
}
