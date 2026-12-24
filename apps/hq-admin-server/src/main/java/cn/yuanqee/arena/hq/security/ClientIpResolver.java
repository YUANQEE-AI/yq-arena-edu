package cn.yuanqee.arena.hq.security;

import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Trusted-proxy-aware client IP resolver supporting canonical IPv4/IPv6 exact literals,
 * address prefixes, and IPv4/IPv6 CIDR blocks (including IPv4-mapped IPv6 addresses).
 * Pure numeric IP parsing guarantees ZERO blocking DNS lookups (never calls InetAddress.getByName).
 */
@Component
public class ClientIpResolver {

    private static final Logger log = LoggerFactory.getLogger(ClientIpResolver.class);

    private record CidrBlock(byte[] networkBytes, int prefixBits) {
        boolean matches(byte[] addrBytes) {
            if (addrBytes == null) {
                return false;
            }
            byte[] candidate = addrBytes;
            if (candidate.length != networkBytes.length) {
                if (networkBytes.length == 4 && candidate.length == 16) {
                    candidate = unwrapIpv4Mapped(candidate);
                    if (candidate == null) return false;
                } else if (networkBytes.length == 16 && candidate.length == 4) {
                    candidate = toIpv4MappedIpv6(candidate);
                } else {
                    return false;
                }
            }
            int fullBytes = prefixBits / 8;
            int remBits = prefixBits % 8;
            for (int i = 0; i < fullBytes; i++) {
                if (candidate[i] != networkBytes[i]) {
                    return false;
                }
            }
            if (remBits > 0) {
                int mask = (0xFF << (8 - remBits)) & 0xFF;
                if ((candidate[fullBytes] & mask) != (networkBytes[fullBytes] & mask)) {
                    return false;
                }
            }
            return true;
        }
    }

    private final Set<ByteBuffer> trustedExactBytes = new HashSet<>();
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
                    } else {
                        log.warn("Ignoring malformed trusted proxy CIDR entry: '{}'", item);
                    }
                } else if (item.endsWith(".") || item.endsWith(":")) {
                    trustedPrefixes.add(item.toLowerCase());
                } else {
                    byte[] exact = parseIpBytes(normalizeIp(item));
                    if (exact != null) {
                        trustedExactBytes.add(canonicalExactKey(exact));
                    } else {
                        log.warn("Ignoring malformed trusted proxy IP entry: '{}'", item);
                    }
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
            return canonicalizeOrOriginal(remoteAddr);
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
        byte[] realIpBytes = !realIp.isEmpty() ? parseIpBytes(realIp) : null;
        if (realIpBytes != null) {
            return formatCanonicalIp(realIpBytes);
        }

        if (!xffHops.isEmpty()) {
            return xffHops.get(0);
        }
        return canonicalizeOrOriginal(remoteAddr);
    }

    public boolean isTrustedProxy(String ip) {
        if (ip == null || ip.isBlank()) return false;
        String norm = normalizeIp(ip);
        byte[] addrBytes = parseIpBytes(norm);
        if (addrBytes == null) {
            return false;
        }
        if (trustedExactBytes.contains(canonicalExactKey(addrBytes))) {
            return true;
        }
        if (!trustedPrefixes.isEmpty()) {
            String lower = norm.toLowerCase();
            String mappedIpv4 = null;
            if (addrBytes.length == 16) {
                byte[] unwrapped = unwrapIpv4Mapped(addrBytes);
                if (unwrapped != null) {
                    mappedIpv4 = formatIpv4(unwrapped);
                }
            }
            for (String prefix : trustedPrefixes) {
                if (lower.startsWith(prefix) || (mappedIpv4 != null && mappedIpv4.startsWith(prefix))) {
                    return true;
                }
            }
        }
        for (CidrBlock cidr : trustedCidrs) {
            if (cidr.matches(addrBytes)) {
                return true;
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
                    byte[] parsed = !hop.isEmpty() ? parseIpBytes(hop) : null;
                    if (parsed != null) {
                        hops.add(formatCanonicalIp(parsed));
                    }
                }
            }
        } else {
            String single = req.getHeader("X-Forwarded-For");
            if (single != null && !single.isBlank()) {
                for (String rawHop : single.split(",")) {
                    String hop = normalizeIp(rawHop);
                    byte[] parsed = !hop.isEmpty() ? parseIpBytes(hop) : null;
                    if (parsed != null) {
                        hops.add(formatCanonicalIp(parsed));
                    }
                }
            }
        }
        return hops;
    }

    private static CidrBlock parseCidr(String cidrSpec) {
        try {
            int slash = cidrSpec.indexOf('/');
            if (slash <= 0 || slash != cidrSpec.lastIndexOf('/')) {
                return null;
            }
            String ipPart = normalizeIp(cidrSpec.substring(0, slash));
            int prefixBits = Integer.parseInt(cidrSpec.substring(slash + 1).trim());
            byte[] bytes = parseIpBytes(ipPart);
            if (bytes == null) return null;
            int maxBits = bytes.length * 8;
            if (prefixBits < 0 || prefixBits > maxBits) return null;
            return new CidrBlock(bytes, prefixBits);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Pure numeric IPv4 / IPv6 literal parser. Rejects hostnames (e.g. dead.beef.de) and ip:port
     * without ever invoking DNS resolution.
     */
    static byte[] parseIpBytes(String ip) {
        if (ip == null || ip.isEmpty() || ip.length() > 64) {
            return null;
        }
        if (ip.indexOf(':') >= 0) {
            return parseIpv6Bytes(ip);
        }
        return parseIpv4Bytes(ip);
    }

    private static byte[] parseIpv4Bytes(String s) {
        int len = s.length();
        if (len < 7 || len > 15) return null;
        byte[] out = new byte[4];
        int partIdx = 0;
        int start = 0;
        for (int i = 0; i <= len; i++) {
            if (i == len || s.charAt(i) == '.') {
                if (partIdx >= 4) return null;
                int segLen = i - start;
                if (segLen < 1 || segLen > 3) return null;
                if (segLen > 1 && s.charAt(start) == '0') return null; // Reject octal-like leading zeros
                int val = 0;
                for (int j = start; j < i; j++) {
                    char c = s.charAt(j);
                    if (c < '0' || c > '9') return null;
                    val = val * 10 + (c - '0');
                }
                if (val > 255) return null;
                out[partIdx++] = (byte) val;
                start = i + 1;
            }
        }
        return partIdx == 4 ? out : null;
    }

    private static byte[] parseIpv6Bytes(String s) {
        // Strip optional link-local zone suffix only if non-empty after valid IPv6 body? Reject '%' for HTTP headers.
        if (s.indexOf('%') >= 0) {
            return null;
        }
        String working = s;
        byte[] embeddedV4 = null;
        int dotIdx = working.indexOf('.');
        if (dotIdx >= 0) {
            // Embedded IPv4 MUST appear strictly in the trailing segment after the last ':'
            int lastColon = working.lastIndexOf(':');
            if (lastColon < 0 || dotIdx < lastColon) {
                return null;
            }
            embeddedV4 = parseIpv4Bytes(working.substring(lastColon + 1));
            if (embeddedV4 == null) {
                return null;
            }
            // Replace trailing IPv4 with two synthetic hex groups (handled directly below)
            working = working.substring(0, lastColon + 1)
                    + Integer.toHexString(((embeddedV4[0] & 0xFF) << 8) | (embeddedV4[1] & 0xFF))
                    + ":"
                    + Integer.toHexString(((embeddedV4[2] & 0xFF) << 8) | (embeddedV4[3] & 0xFF));
        }

        int doubleColon = working.indexOf("::");
        if (doubleColon >= 0 && working.indexOf("::", doubleColon + 2) >= 0) {
            return null; // More than one '::' is invalid
        }

        int[] leftGroups;
        int[] rightGroups;
        if (doubleColon >= 0) {
            String leftPart = working.substring(0, doubleColon);
            String rightPart = working.substring(doubleColon + 2);
            leftGroups = leftPart.isEmpty() ? new int[0] : parseHextets(leftPart);
            rightGroups = rightPart.isEmpty() ? new int[0] : parseHextets(rightPart);
            if (leftGroups == null || rightGroups == null) return null;
            if (leftGroups.length + rightGroups.length >= 8) {
                return null; // '::' must compress at least one zero group
            }
        } else {
            leftGroups = parseHextets(working);
            if (leftGroups == null || leftGroups.length != 8) {
                return null;
            }
            rightGroups = new int[0];
        }

        byte[] out = new byte[16];
        int pos = 0;
        for (int g : leftGroups) {
            out[pos++] = (byte) ((g >>> 8) & 0xFF);
            out[pos++] = (byte) (g & 0xFF);
        }
        int missing = 8 - leftGroups.length - rightGroups.length;
        pos += missing * 2;
        for (int g : rightGroups) {
            out[pos++] = (byte) ((g >>> 8) & 0xFF);
            out[pos++] = (byte) (g & 0xFF);
        }
        return out;
    }

    private static int[] parseHextets(String part) {
        if (part.isEmpty() || part.startsWith(":") || part.endsWith(":")) {
            return null;
        }
        String[] tokens = part.split(":", -1);
        if (tokens.length > 8) return null;
        int[] groups = new int[tokens.length];
        for (int i = 0; i < tokens.length; i++) {
            String tok = tokens[i];
            if (tok.isEmpty() || tok.length() > 4) return null;
            int val = 0;
            for (int j = 0; j < tok.length(); j++) {
                int digit = asciiHexValue(tok.charAt(j));
                if (digit < 0) return null;
                val = (val << 4) | digit;
            }
            groups[i] = val;
        }
        return groups;
    }

    private static int asciiHexValue(char c) {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
    }

    private static String canonicalizeOrOriginal(String ip) {
        byte[] parsed = parseIpBytes(ip);
        return parsed != null ? formatCanonicalIp(parsed) : ip;
    }

    static String formatCanonicalIp(byte[] addrBytes) {
        if (addrBytes == null) return "";
        if (addrBytes.length == 4) {
            return formatIpv4(addrBytes);
        }
        if (addrBytes.length != 16) return "";
        byte[] unwrapped = unwrapIpv4Mapped(addrBytes);
        if (unwrapped != null) {
            return formatIpv4(unwrapped);
        }
        int[] hextets = new int[8];
        for (int i = 0; i < 8; i++) {
            hextets[i] = ((addrBytes[i * 2] & 0xFF) << 8) | (addrBytes[i * 2 + 1] & 0xFF);
        }
        // RFC 5952 canonical IPv6 compression: compress the longest run of >= 2 zero hextets (leftmost on tie)
        int bestStart = -1;
        int bestLen = 0;
        int curStart = -1;
        int curLen = 0;
        for (int i = 0; i < 8; i++) {
            if (hextets[i] == 0) {
                if (curStart < 0) curStart = i;
                curLen++;
                if (curLen > bestLen) {
                    bestStart = curStart;
                    bestLen = curLen;
                }
            } else {
                curStart = -1;
                curLen = 0;
            }
        }
        if (bestLen < 2) {
            bestStart = -1;
            bestLen = 0;
        }
        StringBuilder sb = new StringBuilder(39);
        int i = 0;
        while (i < 8) {
            if (i == bestStart) {
                sb.append("::");
                i += bestLen;
            } else {
                if (i > 0 && i != bestStart + bestLen) {
                    sb.append(':');
                }
                sb.append(Integer.toHexString(hextets[i]));
                i++;
            }
        }
        return sb.toString();
    }

    private static ByteBuffer canonicalExactKey(byte[] bytes) {
        if (bytes.length == 16) {
            byte[] unwrapped = unwrapIpv4Mapped(bytes);
            if (unwrapped != null) {
                return ByteBuffer.wrap(unwrapped);
            }
        }
        return ByteBuffer.wrap(bytes);
    }

    private static byte[] unwrapIpv4Mapped(byte[] v6) {
        if (v6 == null || v6.length != 16) return null;
        for (int i = 0; i < 10; i++) {
            if (v6[i] != 0) return null;
        }
        if ((v6[10] & 0xFF) != 0xFF || (v6[11] & 0xFF) != 0xFF) return null;
        return new byte[]{v6[12], v6[13], v6[14], v6[15]};
    }

    private static byte[] toIpv4MappedIpv6(byte[] v4) {
        byte[] v6 = new byte[16];
        v6[10] = (byte) 0xFF;
        v6[11] = (byte) 0xFF;
        v6[12] = v4[0];
        v6[13] = v4[1];
        v6[14] = v4[2];
        v6[15] = v4[3];
        return v6;
    }

    private static String formatIpv4(byte[] v4) {
        return (v4[0] & 0xFF) + "." + (v4[1] & 0xFF) + "." + (v4[2] & 0xFF) + "." + (v4[3] & 0xFF);
    }

    private static String normalizeIp(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.startsWith("[") && s.endsWith("]") && s.length() > 2) {
            s = s.substring(1, s.length() - 1);
        }
        return s;
    }
}
