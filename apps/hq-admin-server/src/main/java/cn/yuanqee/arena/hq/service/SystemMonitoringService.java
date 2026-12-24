package cn.yuanqee.arena.hq.service;

import cn.yuanqee.arena.hq.config.DataSourceTopologyHolder;
import cn.yuanqee.arena.hq.entity.LicenseRecord;
import cn.yuanqee.arena.hq.entity.Organization;
import cn.yuanqee.arena.hq.repository.*;
import cn.yuanqee.arena.hq.security.TraceIdFilter;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import net.javacrumbs.shedlock.spring.annotation.SchedulerLock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.io.File;
import java.lang.management.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Real-time enterprise observability & operations telemetry collector
 * for the HQ Monitoring Command Center (JVM, OS, PostgreSQL 16, Redis 7, API traffic & School Fleet).
 */
@Service
public class SystemMonitoringService {

    private static final int MAX_HISTORY_POINTS = 36;
    private static final ZoneId CN_ZONE = ZoneId.of("Asia/Shanghai");
    private static final DateTimeFormatter LABEL_FMT = DateTimeFormatter.ofPattern("HH:mm:ss").withZone(CN_ZONE);

    private final DataSourceTopologyHolder topologyHolder;
    private final JdbcTemplate jdbcTemplate;
    private final RedisMiddlewareService redisMiddleware;
    private final EncryptedFileVaultService fileVault;
    private final HqPlatformService platformService;
    private final TraceIdFilter traceIdFilter;
    private final OrganizationRepository orgRepo;
    private final LicenseRecordRepository licenseRepo;
    private final CloudControlCommandRepository commandRepo;
    private final EncryptedDataFileRepository fileRepo;
    private final HqAdminUserRepository adminRepo;
    private final AuditLogRepository auditRepo;
    private final String appVersion;
    private final String backupDir;
    private final String logDir;
    private final String appEndpoint;
    private final String redisEndpoint;

    private static final String KEY_SNAPSHOT = "monitor_snapshot";

    private final ConcurrentLinkedDeque<Map<String, Object>> history = new ConcurrentLinkedDeque<>();
    private final AtomicInteger lastOnlineNodes = new AtomicInteger(0);
    private final AtomicInteger lastOnlineSeats = new AtomicInteger(0);
    private final AtomicReference<Double> lastDbPingMs = new AtomicReference<>(0.0);
    private final Cache<String, Map<String, Object>> snapshotCache = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofSeconds(3))
            .maximumSize(1)
            .build();

    public SystemMonitoringService(
            DataSourceTopologyHolder topologyHolder,
            JdbcTemplate jdbcTemplate,
            RedisMiddlewareService redisMiddleware,
            EncryptedFileVaultService fileVault,
            HqPlatformService platformService,
            TraceIdFilter traceIdFilter,
            OrganizationRepository orgRepo,
            LicenseRecordRepository licenseRepo,
            CloudControlCommandRepository commandRepo,
            EncryptedDataFileRepository fileRepo,
            HqAdminUserRepository adminRepo,
            AuditLogRepository auditRepo,
            MeterRegistry meterRegistry,
            @Value("${yq.hq.version:3.0.0}") String appVersion,
            @Value("${yq.hq.pg-backup-dir:/opt/yq-hq-admin/pg-backups}") String backupDir,
            @Value("${yq.hq.log-dir:/opt/yq-hq-admin/logs}") String logDir,
            @Value("${server.address:127.0.0.1}") String serverAddress,
            @Value("${server.port:18790}") int serverPort,
            @Value("${spring.data.redis.host:127.0.0.1}") String redisHost,
            @Value("${spring.data.redis.port:16380}") int redisPort
    ) {
        this.topologyHolder = topologyHolder;
        this.jdbcTemplate = jdbcTemplate;
        this.redisMiddleware = redisMiddleware;
        this.fileVault = fileVault;
        this.platformService = platformService;
        this.traceIdFilter = traceIdFilter;
        this.orgRepo = orgRepo;
        this.licenseRepo = licenseRepo;
        this.commandRepo = commandRepo;
        this.fileRepo = fileRepo;
        this.adminRepo = adminRepo;
        this.auditRepo = auditRepo;
        this.appVersion = appVersion;
        this.backupDir = backupDir;
        this.logDir = logDir;
        this.appEndpoint = serverAddress + ":" + serverPort;
        this.redisEndpoint = redisHost + ":" + redisPort;
        Gauge.builder("yq_hq_online_nodes", lastOnlineNodes, AtomicInteger::get)
                .description("Online school nodes tracked by HQ monitoring").register(meterRegistry);
        Gauge.builder("yq_hq_online_seats", lastOnlineSeats, AtomicInteger::get)
                .description("Active student seats across online school nodes").register(meterRegistry);
        Gauge.builder("yq_hq_db_ping_ms", lastDbPingMs, AtomicReference::get)
                .description("Latest database ping latency in milliseconds").register(meterRegistry);
    }

    @PostConstruct
    public void seedInitialSample() {
        try {
            refreshLocalReplicaGauges();
        } catch (Exception ignored) {
        }
    }

    /**
     * Unlocked per-replica periodic refresh so Micrometer gauges on EVERY HA pod stay up-to-date
     * for Prometheus scraping without starving non-leader pods.
     */
    @Scheduled(fixedRate = 10000, initialDelay = 10000)
    public void refreshLocalReplicaGauges() {
        try {
            Map<String, Object> point = sampleCurrentPoint();
            history.addLast(point);
            while (history.size() > MAX_HISTORY_POINTS) {
                history.pollFirst();
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * Cluster-wide ShedLocked task that pushes a single authoritative point into shared Redis history.
     */
    @Scheduled(fixedRate = 10000, initialDelay = 10000)
    @SchedulerLock(name = "hq_monitor_sampler", lockAtMostFor = "PT9S", lockAtLeastFor = "PT5S")
    public void recordPeriodicSample() {
        try {
            Map<String, Object> point = sampleCurrentPoint();
            redisMiddleware.pushMonitorHistoryPoint(point, MAX_HISTORY_POINTS);
        } catch (Exception ignored) {
        }
    }

    private Map<String, Object> sampleCurrentPoint() {
        Map<String, Object> runtime = collectRuntimeMetrics();
        double dbMs = measureDbPingMs();
        Map<String, Object> redisTel = redisMiddleware.getTelemetry();
        double redisMs = toDouble(redisTel.get("ping_ms"));
        Map<String, Object> traffic = traceIdFilter.getTrafficSnapshot();

        // Lightweight zero-decryption SQL projection (avoids AES-GCM decrypting every org every 10s)
        List<Map<String, Object>> orgRows = jdbcTemplate.queryForList(
                "SELECT org_id, network_status, online_seats FROM hq_organizations"
        );
        Set<String> liveRedisIds = redisMiddleware.getLiveOnlineOrgIds();
        int onlineNodes = 0;
        int onlineSeats = 0;
        for (Map<String, Object> row : orgRows) {
            String oid = String.valueOf(row.get("org_id"));
            String netStatus = row.get("network_status") != null ? String.valueOf(row.get("network_status")) : "";
            if ("online".equalsIgnoreCase(netStatus) || liveRedisIds.contains(oid)) {
                onlineNodes++;
                onlineSeats += toInt(row.get("online_seats"));
            }
        }

        lastOnlineNodes.set(onlineNodes);
        lastOnlineSeats.set(onlineSeats);
        lastDbPingMs.set(dbMs);

        Instant now = Instant.now();
        Map<String, Object> point = new LinkedHashMap<>();
        point.put("ts", now.toString());
        point.put("label", LABEL_FMT.format(now));
        point.put("cpu_pct", toDouble(runtime.get("system_cpu_pct")));
        point.put("process_cpu_pct", toDouble(runtime.get("process_cpu_pct")));
        point.put("heap_pct", toDouble(runtime.get("jvm_heap_usage_pct")));
        point.put("db_ms", dbMs);
        point.put("redis_ms", redisMs);
        point.put("req_per_min", toInt(traffic.get("req_per_min")));
        point.put("online_nodes", onlineNodes);
        point.put("online_seats", onlineSeats);
        return point;
    }

    public Map<String, Object> buildSnapshot() {
        return snapshotCache.get(KEY_SNAPSHOT, k -> computeSnapshot());
    }

    private Map<String, Object> computeSnapshot() {
        Instant now = Instant.now();
        Map<String, Object> runtime = collectRuntimeMetrics();
        Map<String, Object> database = collectDatabaseMetrics();
        Map<String, Object> redisTel = collectRedisMetrics();
        Map<String, Object> traffic = traceIdFilter.getTrafficSnapshot();
        Map<String, Object> fleet = collectFleetMetrics(now);

        List<Map<String, Object>> alerts = computeAlerts(runtime, database, redisTel, traffic, fleet);
        long criticalCount = alerts.stream().filter(a -> "critical".equals(a.get("severity"))).count();
        long warnCount = alerts.stream().filter(a -> "warn".equals(a.get("severity"))).count();

        int healthScore = 100;
        healthScore -= (int) Math.min(60, criticalCount * 25);
        healthScore -= (int) Math.min(30, warnCount * 6);
        healthScore = Math.max(0, healthScore);
        String healthStatus = criticalCount > 0 ? "critical" : (warnCount > 0 ? "degraded" : "healthy");

        List<Map<String, Object>> services = buildServiceMatrix(runtime, database, redisTel, traffic, fleet);

        List<Map<String, Object>> historyPoints = redisMiddleware.getMonitorHistory(MAX_HISTORY_POINTS);
        if (historyPoints.isEmpty()) {
            historyPoints = new ArrayList<>(history);
        }
        if (historyPoints.isEmpty()) {
            refreshLocalReplicaGauges();
            historyPoints = new ArrayList<>(history);
        }

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("ok", true);
        out.put("service", "yq-hq-admin-server");
        out.put("version", appVersion);
        out.put("server_time", now.toString());
        out.put("health_status", healthStatus);
        out.put("health_score", healthScore);
        out.put("services", services);
        out.put("runtime", runtime);
        out.put("database", database);
        out.put("redis", redisTel);
        out.put("api_traffic", traffic);
        out.put("fleet", fleet);
        out.put("alerts", alerts);
        out.put("history", historyPoints);
        return out;
    }

    private List<Map<String, Object>> buildServiceMatrix(
            Map<String, Object> runtime,
            Map<String, Object> db,
            Map<String, Object> redis,
            Map<String, Object> traffic,
            Map<String, Object> fleet
    ) {
        List<Map<String, Object>> list = new ArrayList<>();

        // 1. Spring Boot Core API
        long err5xx = toLong(traffic.get("status_5xx"));
        double heapPct = toDouble(runtime.get("jvm_heap_usage_pct"));
        String appStatus = (err5xx > 10 || heapPct > 92) ? "DEGRADED" : "UP";
        Map<String, Object> appSvc = new LinkedHashMap<>();
        appSvc.put("id", "spring_boot");
        appSvc.put("name", "总部核心服务");
        appSvc.put("status", appStatus);
        appSvc.put("version", "v" + appVersion + " · Java " + System.getProperty("java.version"));
        appSvc.put("endpoint", appEndpoint);
        appSvc.put("latency_ms", toDouble(traffic.get("avg_latency_ms")));
        appSvc.put("summary", "运行 " + formatUptime(toLong(runtime.get("uptime_seconds")))
                + " · 堆内存 " + runtime.get("jvm_heap_usage_pct") + "% · 异常 " + err5xx);
        appSvc.put("metrics", Map.of(
                "uptime_sec", runtime.get("uptime_seconds"),
                "req_per_min", traffic.get("req_per_min"),
                "threads", runtime.get("jvm_threads_live"),
                "heap_pct", heapPct
        ));
        list.add(appSvc);

        // 2. PostgreSQL 16 Encrypted DB
        boolean dbUp = Boolean.TRUE.equals(db.get("connected"));
        double dbPing = toDouble(db.get("ping_ms"));
        String dbStatus = !dbUp ? "DOWN" : (dbPing > 100 ? "DEGRADED" : "UP");
        Map<String, Object> dbSvc = new LinkedHashMap<>();
        dbSvc.put("id", "postgres");
        dbSvc.put("name", "数据库服务");
        dbSvc.put("status", dbStatus);
        dbSvc.put("version", String.valueOf(db.get("short_version")) + " · Flyway " + db.get("flyway_schema_version"));
        dbSvc.put("endpoint", resolveDbEndpoint());
        dbSvc.put("latency_ms", dbPing);
        dbSvc.put("summary", "连接 " + db.get("active_pg_connections") + "/" + db.get("max_pg_connections")
                + " · 归档 " + db.get("vault_files") + " 份 · 体积 " + db.get("db_size_mb") + " MB");
        dbSvc.put("metrics", Map.of(
                "ping_ms", dbPing,
                "db_size_mb", db.get("db_size_mb"),
                "pgcrypto", db.get("pgcrypto_enabled"),
                "vault_files", db.get("vault_files")
        ));
        list.add(dbSvc);

        // 3. Redis 7 Middleware
        boolean redisUp = Boolean.TRUE.equals(redis.get("connected"));
        boolean redisEnabled = Boolean.TRUE.equals(redis.get("enabled"));
        double redisPing = toDouble(redis.get("ping_ms"));
        String redisStatus = !redisEnabled ? "DEGRADED" : (!redisUp ? "DOWN" : (redisPing > 50 ? "DEGRADED" : "UP"));
        Map<String, Object> redisSvc = new LinkedHashMap<>();
        redisSvc.put("id", "redis");
        redisSvc.put("name", "缓存服务");
        redisSvc.put("status", redisStatus);
        redisSvc.put("version", String.valueOf(redis.get("redis_version")));
        redisSvc.put("endpoint", redisEndpoint);
        redisSvc.put("latency_ms", redisPing);
        redisSvc.put("summary", "内存 " + redis.get("used_memory_human")
                + " · 键数 " + redis.get("cached_keys")
                + " · 会话 " + redis.get("active_sessions"));
        redisSvc.put("metrics", Map.of(
                "ping_ms", redisPing,
                "active_sessions", redis.get("active_sessions"),
                "cached_keys", redis.get("cached_keys"),
                "hit_ratio_pct", redis.get("hit_ratio_pct")
        ));
        list.add(redisSvc);

        // 4. School Node Fleet
        int totalNodes = toInt(fleet.get("total_nodes"));
        int onlineNodes = toInt(fleet.get("online_nodes"));
        int lockedNodes = toInt(fleet.get("locked_nodes"));
        int expiredLic = toInt(fleet.get("expired_licenses"));
        String fleetStatus = (totalNodes > 0 && onlineNodes == 0) ? "DEGRADED"
                : (lockedNodes > 0 || expiredLic > 0 ? "DEGRADED" : "UP");
        Map<String, Object> fleetSvc = new LinkedHashMap<>();
        fleetSvc.put("id", "school_fleet");
        fleetSvc.put("name", "校端节点集群");
        fleetSvc.put("status", fleetStatus);
        fleetSvc.put("version", "强签名 " + fleet.get("strict_hmac_nodes") + " / 兼容 " + fleet.get("hybrid_nodes"));
        fleetSvc.put("endpoint", "在线 " + onlineNodes + "/" + totalNodes + " 节点");
        fleetSvc.put("latency_ms", 0.0);
        fleetSvc.put("summary", "在线席位 " + fleet.get("total_online_seats") + "/" + fleet.get("total_authorized_seats")
                + " · 待执行指令 " + fleet.get("pending_commands"));
        fleetSvc.put("metrics", Map.of(
                "online_nodes", onlineNodes,
                "total_nodes", totalNodes,
                "online_seats", fleet.get("total_online_seats"),
                "pending_commands", fleet.get("pending_commands")
        ));
        list.add(fleetSvc);

        return list;
    }

    private Map<String, Object> collectRuntimeMetrics() {
        MemoryMXBean memBean = ManagementFactory.getMemoryMXBean();
        MemoryUsage heap = memBean.getHeapMemoryUsage();
        MemoryUsage nonHeap = memBean.getNonHeapMemoryUsage();
        ThreadMXBean threadBean = ManagementFactory.getThreadMXBean();
        RuntimeMXBean rtBean = ManagementFactory.getRuntimeMXBean();
        OperatingSystemMXBean osBean = ManagementFactory.getOperatingSystemMXBean();

        double heapUsedMb = round1(heap.getUsed() / (1024.0 * 1024.0));
        long maxBytes = heap.getMax() > 0 ? heap.getMax() : Runtime.getRuntime().maxMemory();
        double heapMaxMb = round1(maxBytes / (1024.0 * 1024.0));
        double heapPct = maxBytes > 0 ? round1((heap.getUsed() * 100.0) / maxBytes) : 0.0;
        double nonHeapMb = round1(Math.max(0, nonHeap.getUsed()) / (1024.0 * 1024.0));

        long gcCount = 0;
        long gcTimeMs = 0;
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            if (gc.getCollectionCount() > 0) gcCount += gc.getCollectionCount();
            if (gc.getCollectionTime() > 0) gcTimeMs += gc.getCollectionTime();
        }

        double processCpuPct = -1.0;
        double systemCpuPct = -1.0;
        long hostRamTotalBytes = -1L;
        long hostRamFreeBytes = -1L;

        if (osBean instanceof com.sun.management.OperatingSystemMXBean sunOs) {
            double pCpu = sunOs.getProcessCpuLoad();
            if (pCpu >= 0.0 && pCpu <= 1.0) processCpuPct = round1(pCpu * 100.0);
            double sCpu = sunOs.getCpuLoad();
            if (sCpu >= 0.0 && sCpu <= 1.0) systemCpuPct = round1(sCpu * 100.0);
            hostRamTotalBytes = sunOs.getTotalMemorySize();
            hostRamFreeBytes = sunOs.getFreeMemorySize();
        }
        if (systemCpuPct < 0) {
            double load = osBean.getSystemLoadAverage();
            int cpus = Math.max(1, osBean.getAvailableProcessors());
            systemCpuPct = load >= 0 ? Math.min(100.0, round1((load / cpus) * 100.0)) : 0.0;
        }
        if (processCpuPct < 0) processCpuPct = 0.0;
        double hostRamTotalGb = hostRamTotalBytes > 0 ? round1(hostRamTotalBytes / (1024.0 * 1024.0 * 1024.0)) : 0.0;
        double hostRamUsedGb = (hostRamTotalBytes > 0 && hostRamFreeBytes >= 0)
                ? round1((hostRamTotalBytes - hostRamFreeBytes) / (1024.0 * 1024.0 * 1024.0)) : 0.0;
        double hostRamPct = hostRamTotalBytes > 0
                ? round1(((hostRamTotalBytes - Math.max(0, hostRamFreeBytes)) * 100.0) / hostRamTotalBytes) : 0.0;

        File diskProbe = resolveDiskProbeDir();
        long diskTotal = diskProbe.getTotalSpace();
        long diskUsable = diskProbe.getUsableSpace();
        double diskTotalGb = diskTotal > 0 ? round1(diskTotal / (1024.0 * 1024.0 * 1024.0)) : 0.0;
        double diskFreeGb = diskUsable > 0 ? round1(diskUsable / (1024.0 * 1024.0 * 1024.0)) : 0.0;
        double diskUsedPct = diskTotal > 0 ? round1(((diskTotal - diskUsable) * 100.0) / diskTotal) : 0.0;

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("java_version", System.getProperty("java.version"));
        m.put("os_name", osBean.getName() + " " + osBean.getArch());
        m.put("available_processors", osBean.getAvailableProcessors());
        m.put("system_load_avg_1m", round2(Math.max(0.0, osBean.getSystemLoadAverage())));
        m.put("process_cpu_pct", processCpuPct);
        m.put("system_cpu_pct", systemCpuPct);
        m.put("jvm_heap_used_mb", heapUsedMb);
        m.put("jvm_heap_max_mb", heapMaxMb);
        m.put("jvm_heap_usage_pct", heapPct);
        m.put("jvm_nonheap_used_mb", nonHeapMb);
        m.put("jvm_threads_live", threadBean.getThreadCount());
        m.put("jvm_threads_peak", threadBean.getPeakThreadCount());
        m.put("jvm_threads_daemon", threadBean.getDaemonThreadCount());
        m.put("jvm_gc_count", gcCount);
        m.put("jvm_gc_time_ms", gcTimeMs);
        m.put("host_ram_total_gb", hostRamTotalGb);
        m.put("host_ram_used_gb", hostRamUsedGb);
        m.put("host_ram_usage_pct", hostRamPct);
        m.put("disk_total_gb", diskTotalGb);
        m.put("disk_free_gb", diskFreeGb);
        m.put("disk_usage_pct", diskUsedPct);
        m.put("uptime_seconds", rtBean.getUptime() / 1000L);
        m.put("started_at", Instant.ofEpochMilli(rtBean.getStartTime()).toString());
        return m;
    }

    private Map<String, Object> collectDatabaseMetrics() {
        boolean connected = false;
        double pingMs = measureDbPingMs();
        if (pingMs >= 0) connected = true;
        else pingMs = 0.0;

        String fullVersion = "PostgreSQL 16 (Docker)";
        String shortVersion = "PostgreSQL 16";
        boolean pgcryptoEnabled = false;
        String flywayVersion = "V2";
        double dbSizeMb = 0.0;
        int activePgConn = 0;
        int maxPgConn = 100;

        try {
            String ver = jdbcTemplate.queryForObject("SELECT version()", String.class);
            if (ver != null) {
                fullVersion = ver.length() > 72 ? ver.substring(0, 72) : ver;
                String[] parts = ver.split("\\s+");
                if (parts.length >= 2) shortVersion = parts[0] + " " + parts[1];
            }
            Integer extCnt = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM pg_extension WHERE extname = 'pgcrypto'", Integer.class);
            pgcryptoEnabled = extCnt != null && extCnt > 0;

            Long sizeBytes = jdbcTemplate.queryForObject(
                    "SELECT pg_database_size(current_database())", Long.class);
            if (sizeBytes != null) dbSizeMb = round2(sizeBytes / (1024.0 * 1024.0));

            Integer act = jdbcTemplate.queryForObject(
                    "SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database()", Integer.class);
            if (act != null) activePgConn = act;

            String maxConnStr = jdbcTemplate.queryForObject("SHOW max_connections", String.class);
            if (maxConnStr != null) maxPgConn = Integer.parseInt(maxConnStr.trim());
        } catch (Exception ignored) {
            shortVersion = "H2 (Test Mode)";
            fullVersion = "H2 PostgreSQL Compatibility Mode";
        }

        try {
            String fv = jdbcTemplate.queryForObject(
                    "SELECT version FROM flyway_schema_history WHERE success = TRUE ORDER BY installed_rank DESC LIMIT 1",
                    String.class);
            if (fv != null && !fv.isBlank()) flywayVersion = "V" + fv;
        } catch (Exception ignored) {
        }

        Map<String, Object> hikari = topologyHolder.extractHikariMetrics(topologyHolder.getPrimaryDataSource());

        long vaultFiles = fileRepo.count();
        long vaultBytes = fileRepo.sumEncryptedBytes();

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("connected", connected);
        m.put("ping_ms", pingMs);
        m.put("engine", fullVersion);
        m.put("short_version", shortVersion);
        m.put("pgcrypto_enabled", pgcryptoEnabled);
        m.put("flyway_schema_version", flywayVersion);
        m.put("db_size_mb", dbSizeMb);
        m.put("active_pg_connections", activePgConn);
        m.put("max_pg_connections", maxPgConn);
        m.put("hikari", hikari);
        m.put("read_write_split", topologyHolder.getReadWriteSplitTelemetry());
        m.put("encrypted_tables", VaultMaintenanceService.ENCRYPTED_TABLE_COUNT);
        m.put("disk_plaintext_files", 0);
        m.put("vault_files", vaultFiles);
        m.put("vault_encrypted_bytes", vaultBytes);
        m.put("key_version", fileVault.getActiveKeyVersion());
        m.put("key_fingerprint", fileVault.getKeyFingerprint());
        m.put("backup", inspectLatestBackup());
        return m;
    }

    private Map<String, Object> inspectLatestBackup() {
        Map<String, Object> b = new LinkedHashMap<>();
        b.put("available", false);
        b.put("backup_count", 0);
        b.put("latest_file", null);
        b.put("latest_size_kb", 0.0);
        b.put("latest_at", null);
        try {
            Path dir = Path.of(backupDir);
            if (!Files.isDirectory(dir)) return b;
            List<Path> dumps = new ArrayList<>();
            try (var stream = Files.list(dir)) {
                stream.filter(p -> Files.isRegularFile(p) && p.getFileName().toString().endsWith(".dump"))
                        .forEach(dumps::add);
            }
            if (dumps.isEmpty()) return b;
            dumps.sort((a, c) -> {
                try {
                    return Files.getLastModifiedTime(c).compareTo(Files.getLastModifiedTime(a));
                } catch (Exception e) {
                    return 0;
                }
            });
            Path latest = dumps.get(0);
            b.put("available", true);
            b.put("backup_count", dumps.size());
            b.put("latest_file", latest.getFileName().toString());
            b.put("latest_size_kb", round1(Files.size(latest) / 1024.0));
            b.put("latest_at", Files.getLastModifiedTime(latest).toInstant().toString());
        } catch (Exception ignored) {
        }
        return b;
    }

    private Map<String, Object> collectRedisMetrics() {
        Map<String, Object> tel = new LinkedHashMap<>(redisMiddleware.getTelemetry());
        long hits = toLong(tel.get("cache_hits"));
        long misses = toLong(tel.get("cache_misses"));
        double hitRatio = (hits + misses) > 0 ? round1((hits * 100.0) / (hits + misses)) : 0.0;
        tel.put("hit_ratio_pct", hitRatio);
        return tel;
    }

    private Map<String, Object> collectFleetMetrics(Instant now) {
        List<Organization> orgs = orgRepo.findAllByOrderByCreatedAtDesc();
        Map<String, LicenseRecord> currentByOrg = new HashMap<>();
        for (LicenseRecord lic : licenseRepo.findByCurrentTrueOrderByIssuedAtDesc()) {
            currentByOrg.putIfAbsent(lic.getOrgId(), lic);
        }
        Set<String> liveRedisIds = redisMiddleware.getLiveOnlineOrgIds();

        int onlineNodes = 0;
        int liveRedisCount = 0;
        int offlineNodes = 0;
        int lockedNodes = 0;
        int strictHmacNodes = 0;
        int hybridNodes = 0;
        int totalOnlineSeats = 0;
        int totalAuthSeats = 0;
        int expiringLicenses = 0;
        int expiredLicenses = 0;

        List<Map<String, Object>> nodes = new ArrayList<>();
        for (Organization o : orgs) {
            LicenseRecord lic = currentByOrg.get(o.getOrgId());
            Map<String, Object> eval = lic != null ? platformService.evaluateLicense(lic) : Map.of("effective_status", "unlicensed");
            String licStatus = String.valueOf(eval.getOrDefault("effective_status", "unlicensed"));
            if ("expiring".equals(licStatus)) expiringLicenses++;
            if ("expired".equals(licStatus) || "revoked".equals(licStatus)) expiredLicenses++;

            boolean liveRedis = liveRedisIds.contains(o.getOrgId());
            boolean isOnline = liveRedis || "online".equalsIgnoreCase(o.getNetworkStatus());
            if (liveRedis) liveRedisCount++;
            if (isOnline) onlineNodes++;
            else offlineNodes++;

            boolean locked = o.isCloudLocked() || !"active".equalsIgnoreCase(o.getStatus());
            if (locked) lockedNodes++;

            String authMode = o.getDeviceAuthMode() != null ? o.getDeviceAuthMode() : "hybrid";
            if ("strict_hmac".equalsIgnoreCase(authMode)) strictHmacNodes++;
            else hybridNodes++;

            int authSeats = lic != null ? lic.getStudentSeats() : 0;
            int seatsOnline = isOnline ? o.getOnlineSeats() : 0;
            totalAuthSeats += authSeats;
            totalOnlineSeats += seatsOnline;

            Long hbAgeSec = null;
            if (o.getLastHeartbeatAt() != null && !o.getLastHeartbeatAt().isBlank()) {
                try {
                    hbAgeSec = Math.max(0L, Duration.between(Instant.parse(o.getLastHeartbeatAt()), now).getSeconds());
                } catch (Exception ignored) {
                }
            }

            Map<String, Object> node = new LinkedHashMap<>();
            node.put("org_id", o.getOrgId());
            node.put("org_code", o.getOrgCode());
            node.put("school_name", o.getSchoolName());
            node.put("venue_name", o.getVenueName());
            node.put("region", o.getRegion());
            node.put("server_serial", o.getServerSerial());
            node.put("device_auth_mode", authMode);
            node.put("network_status", isOnline ? "online" : "offline");
            node.put("live_redis_online", liveRedis);
            node.put("online_seats", seatsOnline);
            node.put("authorized_seats", authSeats);
            node.put("seat_usage_pct", authSeats > 0 ? Math.min(100.0, round1((seatsOnline * 100.0) / authSeats)) : 0.0);
            node.put("sku", lic != null ? lic.getSku() : "—");
            node.put("license_status", licStatus);
            node.put("days_until_expiry", eval.get("days_until_expiry"));
            node.put("cloud_locked", o.isCloudLocked());
            node.put("cloud_lock_reason", o.getCloudLockReason());
            node.put("status", o.getStatus());
            node.put("client_version", o.getClientVersion());
            node.put("last_heartbeat_at", o.getLastHeartbeatAt());
            node.put("heartbeat_age_sec", hbAgeSec);
            nodes.add(node);
        }

        // Sort: live Redis online first, then online, then offline
        nodes.sort((a, b) -> {
            int r = Boolean.compare(Boolean.TRUE.equals(b.get("live_redis_online")), Boolean.TRUE.equals(a.get("live_redis_online")));
            if (r != 0) return r;
            return Boolean.compare("online".equals(b.get("network_status")), "online".equals(a.get("network_status")));
        });

        long pendingCommands = commandRepo.countByStatusIn(List.of("pending", "delivered"));
        long ackedCommands = commandRepo.countByStatusIn(List.of("acked"));

        Map<String, Object> m = new LinkedHashMap<>();
        m.put("total_nodes", orgs.size());
        m.put("online_nodes", onlineNodes);
        m.put("live_redis_online_nodes", liveRedisCount);
        m.put("offline_nodes", offlineNodes);
        m.put("locked_nodes", lockedNodes);
        m.put("strict_hmac_nodes", strictHmacNodes);
        m.put("hybrid_nodes", hybridNodes);
        m.put("total_online_seats", totalOnlineSeats);
        m.put("total_authorized_seats", totalAuthSeats);
        m.put("seat_usage_pct", totalAuthSeats > 0 ? round1((totalOnlineSeats * 100.0) / totalAuthSeats) : 0.0);
        m.put("pending_commands", pendingCommands);
        m.put("acked_commands", ackedCommands);
        m.put("expiring_licenses", expiringLicenses);
        m.put("expired_licenses", expiredLicenses);
        m.put("active_rbac_users", adminRepo.count());
        m.put("total_audit_logs", auditRepo.count());
        m.put("nodes", nodes);
        return m;
    }

    public List<Map<String, Object>> computeAlerts(
            Map<String, Object> runtime,
            Map<String, Object> db,
            Map<String, Object> redis,
            Map<String, Object> traffic,
            Map<String, Object> fleet
    ) {
        List<Map<String, Object>> alerts = new ArrayList<>();
        if (!Boolean.TRUE.equals(db.get("connected"))) {
            alerts.add(alert("db_down", "critical", "数据库", "数据库连接异常", "数据库探针未响应，请检查数据库实例状态", "vault"));
        }
        if (Boolean.TRUE.equals(redis.get("enabled")) && !Boolean.TRUE.equals(redis.get("connected"))) {
            alerts.add(alert("redis_down", "critical", "缓存服务", "缓存连接中断", "会话与心跳状态已降级，请检查缓存服务实例", "vault"));
        }
        long evictedKeys = toLong(redis.get("evicted_keys"));
        if (evictedKeys > 0) {
            alerts.add(alert("redis_evicted_keys", "critical", "缓存服务",
                    "Redis 发生键驱逐（evicted_keys=" + evictedKeys + "）",
                    "内存承压导致 volatile-lru 驱逐键，可能影响防重放 Nonce、TOTP 与限流安全状态，请立即扩容 maxmemory",
                    "vault"));
        }
        if (toDouble(runtime.get("jvm_heap_usage_pct")) >= 85.0) {
            alerts.add(alert("jvm_heap", "warn", "运行时", "JVM 堆内存偏高", "当前堆内存使用率 " + runtime.get("jvm_heap_usage_pct") + "%", "monitor"));
        }
        if (toDouble(runtime.get("disk_usage_pct")) >= 85.0) {
            alerts.add(alert("disk_high", "warn", "存储空间", "磁盘剩余空间偏低", "根分区使用率 " + runtime.get("disk_usage_pct") + "%", "monitor"));
        }
        if (toLong(traffic.get("status_5xx")) > 0) {
            alerts.add(alert("http_5xx", "warn", "接口服务", "存在 5xx 响应", "累计 " + traffic.get("status_5xx") + " 次服务端异常响应", "logs"));
        }
        int expiring = toInt(fleet.get("expiring_licenses"));
        if (expiring > 0) {
            alerts.add(alert("lic_expiring", "warn", "授权管理", expiring + " 所单位授权即将到期", "30 天内存在临期授权，请及时安排续期", "licenses"));
        }
        int expired = toInt(fleet.get("expired_licenses"));
        if (expired > 0) {
            alerts.add(alert("lic_expired", "critical", "授权管理", expired + " 所单位授权已失效", "存在过期或吊销授权，请尽快处理", "licenses"));
        }
        int offline = toInt(fleet.get("offline_nodes"));
        if (offline > 0) {
            alerts.add(alert("node_offline", "info", "校端节点", offline + " 个节点当前离线", "暂未收到近期心跳上报", "control"));
        }
        long pending = toLong(fleet.get("pending_commands"));
        if (pending > 0) {
            alerts.add(alert("cmd_pending", "info", "远程控制", pending + " 条指令待回执", "等待校端拉取执行", "control"));
        }
        int hybrid = toInt(fleet.get("hybrid_nodes"));
        if (hybrid > 0) {
            alerts.add(alert("hmac_hybrid", "info", "安全基线", hybrid + " 台节点处于兼容鉴权模式", "建议完成设备密钥配置后升级为强签名校验", "orgs"));
        }
        return alerts;
    }

    private static Map<String, Object> alert(String id, String severity, String source, String title, String detail, String targetTab) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", id);
        m.put("severity", severity);
        m.put("source", source);
        m.put("title", title);
        m.put("detail", detail);
        m.put("target_tab", targetTab);
        return m;
    }

    private double measureDbPingMs() {
        long start = System.nanoTime();
        try {
            jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            return round2((System.nanoTime() - start) / 1_000_000.0);
        } catch (Exception e) {
            return -1.0;
        }
    }

    private String resolveDbEndpoint() {
        try {
            String rawUrl = topologyHolder.getPrimaryDataSource() != null
                    ? topologyHolder.getPrimaryDataSource().getJdbcUrl()
                    : null;
            if (rawUrl == null || rawUrl.isBlank()) return "primary-db";
            String masked = DataSourceTopologyHolder.maskJdbcUrl(rawUrl);
            int idx = masked.indexOf("://");
            if (idx > 0) {
                String after = masked.substring(idx + 3);
                int slash = after.indexOf('/');
                return slash > 0 ? after.substring(0, slash) : after;
            }
            return masked.length() > 48 ? masked.substring(0, 48) : masked;
        } catch (Exception e) {
            return "primary-db";
        }
    }

    private File resolveDiskProbeDir() {
        for (String candidate : List.of(backupDir, logDir, ".")) {
            if (candidate != null && !candidate.isBlank()) {
                File f = new File(candidate);
                if (f.exists() && f.getTotalSpace() > 0) {
                    return f;
                }
            }
        }
        return new File("/");
    }

    private static String formatUptime(long sec) {
        long d = sec / 86400;
        long h = (sec % 86400) / 3600;
        long m = (sec % 3600) / 60;
        if (d > 0) return d + "天" + h + "时";
        if (h > 0) return h + "时" + m + "分";
        return Math.max(1, m) + "分钟";
    }

    private static double round1(double v) { return Math.round(v * 10.0) / 10.0; }
    private static double round2(double v) { return Math.round(v * 100.0) / 100.0; }
    private static double toDouble(Object o) { return o instanceof Number n ? n.doubleValue() : 0.0; }
    private static long toLong(Object o) { return o instanceof Number n ? n.longValue() : 0L; }
    private static int toInt(Object o) { return o instanceof Number n ? n.intValue() : 0; }
}
