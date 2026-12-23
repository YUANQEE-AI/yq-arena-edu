package cn.yuanqee.arena.hq.security;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;

/**
 * Trusted-proxy-aware client IP resolver supporting exact IPs, address prefixes, and IPv4/IPv6 CIDR blocks.
 * Never trusts client-spoofable X-Real-IP / X-Forwarded-For headers unless the direct socket peer
 * (request.getRemoteAddr()) belongs to the configured trusted proxy allowlist.
 */
@Component
public class ClientIpResolver {

    private record CidrBlock(byte[] networkBytes, int prefixBits) {
        boolean matches(byte[] addrBytes) {
            if (addrBytes == null || addrBytes.length != networkBytes.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            int remBits = prefixBits % 8;
            for (int i = 0; i < fullBytes; i++) {
                if (addrBytes[i] != networkBytes[i]) {
                    return false;
                }
            }
            if (remBits > 0) {
                int mask = (0xFF << (8 - remBits)) & 0xFF;
                if ((addrBytes[fullBytes] & mask) != (networkBytes[fullBytes] & mask)) {
                    return false;
                }
            }
            return true;
        }
    }

    private final List<String> trustedExact = new ArrayList<>();
    private final List<String> trustedPrefixes = new ArrayList<>();
    private final List<CidrBlock> trustedCidrs = new ArrayList<>();

    public ClientIpResolver(
            @Value("${yq.hq.security.trusted-proxies:127.0.0.1,::1,0:0:0:0:0:0:0:1,10.,172.16.,172.17.,172.18.,172.19.,172.20.,172.21.,172.22.,172.23.,172.24.,172.25.,172.26.,172.27.,172.28.,172.29.,172.30.,172.31.,192.168.}")
            String trustedProxiesCsv
    ) {
        if (trustedProxiesCsv != null) {
            for (String raw : trustedProxiesCsv.split(",")) {
                String item = raw.trim();
                if (item.isEmpty()) continue;
                int slash = item.indexOf('/');
                if (slash > 0) {
                    CidrBlock cidr = parseCidr(item);
                    if (cidr != null) {
                        trustedCidrs.add(cidr);
                    }
                } else if (item.endsWith(".") || item.endsWith(":")) {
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

        // Behind a trusted reverse proxy: walk X-Forwarded-For right-to-left across all header lines,
        // picking the rightmost hop that is NOT a trusted proxy (cannot be forged by an upstream client).
        List<String> xffHops = collectXffHops(req);
        for (int i = xffHops.size() - 1; i >= 0; i--) {
            String hop = xffHops.get(i);
            if (!isTrustedProxy(hop)) {
                return hop;
            }
        }

        // Fallback to X-Real-IP (e.g., single-hop Nginx proxy_set_header X-Real-IP $remote_addr without XFF)
        String realIp = normalizeIp(req.getHeader("X-Real-IP"));
        if (!realIp.isEmpty() && isPlausibleIp(realIp)) {
            return realIp;
        }

        if (!xffHops.isEmpty()) {
            return xffHops.get(0);
        }
        return remoteAddr;
    }

    public boolean isTrustedProxy(String ip) {
        if (ip == null || ip.isBlank()) return false;
        if (trustedExact.contains(ip)) return true;
        for (String prefix : trustedPrefixes) {
            if (ip.startsWith(prefix)) return true;
        }
        if (!trustedCidrs.isEmpty() && isPlausibleIp(ip)) {
            byte[] addrBytes = parseIpBytes(ip);
            if (addrBytes != null) {
                for (CidrBlock cidr : trustedCidrs) {
                    if (cidr.matches(addrBytes)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private static List<String> collectXffHops(HttpServletRequest req) {
        List<String> hops = new ArrayList<>();
        Enumeration<String> headerValues = req.getHeaders("X-Forwarded-For");
        if (headerValues != null) {
            while (headerValues.hasMoreElements()) {
                String val = headerValues.nextElement();
                if (val == null || val.isBlank()) continue;
                for (String rawHop : val.split(",")) {
                    String hop = normalizeIp(rawHop);
                    if (!hop.isEmpty() && isPlausibleIp(hop)) {
                        hops.add(hop);
                    }
                }
            }
        } else {
            String single = req.getHeader("X-Forwarded-For");
            if (single != null && !single.isBlank()) {
                for (String rawHop : single.split(",")) {
                    String hop = normalizeIp(rawHop);
                    if (!hop.isEmpty() && isPlausibleIp(hop)) {
                        hops.add(hop);
                    }
                }
            }
        }
        return hops;
    }

    private static CidrBlock parseCidr(String cidrSpec) {
        try {
            int slash = cidrSpec.indexOf('/');
            String ipPart = normalizeIp(cidrSpec.substring(0, slash));
            int prefixBits = Integer.parseInt(cidrSpec.substring(slash + 1).trim());
            if (!isPlausibleIp(ipPart)) return null;
            byte[] bytes = parseIpBytes(ipPart);
            if (bytes == null) return null;
            int maxBits = bytes.length * 8;
            if (prefixBits < 0 || prefixBits > maxBits) return null;
            return new CidrBlock(bytes, prefixBits);
        } catch (Exception e) {
            return null;
        }
    }

    private static byte[] parseIpBytes(String ip) {
        try {
            // Avoid DNS lookups: isPlausibleIp ensures only numeric/hex IP literals reach getByName
            return InetAddress.getByName(ip).getAddress();
        } catch (Exception e) {
            return null;
        }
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
