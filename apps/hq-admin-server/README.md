# YQ Arena 具身智能教育实训平台 · 总管理端服务 (`yq-hq-admin-server` v3.0)

基于 **Spring Boot 3.4 + Spring Security 6 + Java 21 + Gradle 8.11 + Flyway + Docker PostgreSQL 16 + Docker Redis 7** 构建的企业级多单位授权与云端控制总管理端，统一部署于 **`https://edu.arena.yuanqee.cn/master/`**（小学学生端 `/pupil`、老师端 `/teacher`、学校管理端 `/admin`）。

## 企业级核心架构（v3.0）

1. **Spring Security 6 + 四级 RBAC 与双令牌轮换**
   - 内置四级最小权限角色体系，全接口通过 `@PreAuthorize` 强制鉴权：
     - `super_admin`（超级管理员）：全功能 + 管理员账号管理 + 在线主密钥重加密 + Actuator 监控指标
     - `license_manager`（商务授权员）：单位管理、授权签发/续期、点卡核销、课程包管理
     - `ops_operator`（运维巡检员）：云端远程控制指令派发、刷新缓存、教师账号管理
     - `auditor`（只读审计员）：全局只读看板、分页审计日志、CSV 导出（禁止写操作）
   - **Access Token (2h) + 单次轮换 Refresh Token (7d)**：刷新后旧 Refresh Token 原子作废，拦截重放；登出/改密/停用账号即时吊销全部 Redis 会话。
   - 默认演示账号（仅 `yq.hq.seed-demo=true` 生效）：`admin / admin123`、`hqadmin / hqadmin123`、`opsadmin / opsadmin123`、`auditor / auditor123`。

2. **Flyway 版本化数据库迁移 + Docker PostgreSQL 16 全密文存储**
   - 生产关闭 `ddl-auto: update`，采用 `hibernate.ddl-auto: validate` + **Flyway**（`V1__init_encrypted_schema.sql`、`V2__enterprise_rbac_and_device_auth.sql`）管理全部 10 张业务表与 12 组复合索引。
   - **多版本主密钥环（AES-256-GCM + HMAC-SHA256 盲索引）**：通过 `YQ_DB_ENCRYPTION_KEY` / `YQ_DB_ENCRYPTION_KEY_VERSION` / `YQ_DB_ENCRYPTION_KEY_PREV` 支持零停机在线滚动重加密（`POST /api/v1/vault/rotate-encryption`）。
   - **密文数据文件库 (`hq_encrypted_files`)**：数字签名私钥、公钥、授权凭证及点卡凭证均加密为 `BYTEA` 入库，宿主机磁盘零明文文件；私钥严格禁止经 API 下载。
   - **自动化每日加密备份**：配合 `systemd` 定时任务 `yq-hq-pg-backup.timer` 每日自动导出压缩归档（`chmod 600`）并按保留策略清理旧备份。

3. **校端设备防重放双向 HMAC-SHA256 认证**
   - 每台纳管校端设备自动签发独立 `device_secret`（加密落库，支持在线轮换），支持 `hybrid`（兼容平滑升级）与 `strict_hmac`（强制验签）两种模式。
   - 校端上报心跳与指令回执须携带 `X-YQ-Timestamp`（±300s 窗口）、`X-YQ-Nonce`（Redis `SETNX` 10 分钟防重放）与 `X-YQ-Signature`（HMAC-SHA256）。

4. **Redis 7 非阻塞分布式中间件（`yq-hq-redis`，`127.0.0.1:16380`）**
   - 100% 采用非阻塞游标 `SCAN` 替代 `KEYS *`，杜绝线上主线程卡顿。
   - 覆盖密文双令牌会话、登录防爆破锁定、心跳滑动限流、Nonce 防重放、90s 在线校端心跳感知、加密大盘缓存（写穿失效）及 `yq:hq:channel:control` Pub/Sub 事件总线。

5. **契约校验、OpenAPI 3 文档与可观测性**
   - 全量请求改用 Java 21 `record` DTO + Jakarta `@Valid` 校验，统一由 `@RestControllerAdvice` 返回含 `code`、`message`、`field_errors`、`trace_id` 的规范 JSON。
   - 全链路 `TraceIdFilter` 自动注入响应头 `X-Trace-Id` 与日志 MDC `%X{traceId}`。
   - **Springdoc OpenAPI 3 / Swagger UI**：`/master/swagger-ui/index.html`（规范 JSON：`/master/v3/api-docs`）。
   - **Spring Boot Actuator & Prometheus**：`/master/actuator/health`（含 liveness/readiness 探针公开）；`/master/actuator/metrics` 与 `/master/actuator/prometheus` 仅限 `SUPER_ADMIN` / `OPS_OPERATOR` 访问。
   - **系统与服务实时监控大屏**：总管理端侧边栏「监控大屏」及一键全屏大屏（`https://edu.arena.yuanqee.cn/master/?tab=monitor&fullscreen=1`），实时采集 JVM/CPU/内存/磁盘、PostgreSQL 16（连接池/体积/每日加密备份）、Redis 7、API 流量链路、限流/幂等遥测、告警通道状态及全国校端心跳态势（接口 `GET /master/api/v1/monitor/snapshot`）。

6. **生产级防护与治理组件（AOP 幂等、Bucket4j 限流、虚拟线程告警、异步 JSON 日志）**
   - **Spring AOP 声明式幂等与审计切面（`@Idempotent` / `@AuditAction`）**：覆盖新建单位、授权签发/更新、点卡生成、云控指令派发、主密钥重加密及告警通道测试等高危写接口；支持显式 `Idempotency-Key` 请求头或载荷 SHA-256 指纹 + Redis `SETNX` 原子防重（重复拦截返回 `409 DUPLICATE_REQUEST`，异常自动释放锁），并输出含 `traceId` 与耗时的结构化 `AUDIT` 审计事件。
   - **Bucket4j + Lettuce Redis 分布式分级限流（`RateLimitFilter`）**：内置 `AUTH`（25 次/分）、`HEAVY`（30 次/分，覆盖导出/下载/重加密）、`API_GENERAL`（240 次/分）三档令牌桶策略；响应自动注入 `X-Rate-Limit-Remaining` 与 `X-Rate-Limit-Policy`，超限返回 `429 RATE_LIMITED` 与 `Retry-After`；Redis 不可用时自动降级为有界本地令牌桶。
   - **Java 21 虚拟线程 + 异步告警推送引擎（`AlertDispatchService`）**：开启 `spring.threads.virtual.enabled=true` 与 `@EnableAsync`，定时巡检监控告警并基于 Redis 冷却去重防风暴，支持钉钉（`dingtalk`）、飞书（`feishu`）、企业微信（`wecom`）、通用 JSON Webhook（`YQ_ALERT_WEBHOOK_URL` / `YQ_ALERT_WEBHOOK_TYPE`）与 SMTP 邮件（`YQ_ALERT_MAIL_TO`），提供 `POST /master/api/v1/monitor/alerts/test` 一键通道自检（未配置外部通道时自动演练记录）。
   - **Logstash 异步滚动 JSON 日志（`logback-spring.xml`）**：非测试环境通过 `AsyncAppender`（`neverBlock=true`）将含 `traceId`、`service`、`version` 的标准 JSON 日志写入 `${YQ_LOG_DIR}/yq-hq-admin.json.log`，按天+50MB 切分压缩（`.gz`），保留 30 天且总容量上限 1GB，可直接对接 Loki / ELK / Filebeat。

7. **轻量级复杂统计与政企合规增强（v3.1）**
   - **多维统计与动态报表引擎（`JPA Specification` + `NamedParameterJdbcTemplate`）**：无需引入 MyBatis，支持单位类型、授权 SKU、服务/联网状态、设备认证模式、时间范围、按日/按月粒度及密文解密后的省市区域与关键词组合筛选（`POST /api/v1/analytics/summary`、`POST /api/v1/analytics/orgs/query`），自动生成 KPI、多维占比、运营趋势、续期预警漏斗与动态小计；通过 **EasyExcel 4.0** 流式导出 3 Sheet 正式 `.xlsx` 报表（`GET /api/v1/analytics/export-xlsx`）及 CSV 报表（`GET /api/v1/analytics/export`）。
   - **ShedLock 分布式任务锁 + 优雅停机 + 持久化 Outbox 重试队列**：Flyway `V3` 新增 `shedlock` 与 `hq_async_outbox`（内容全密文落库）；定时告警与 Outbox 重试 Worker 受 Redis/JDBC ShedLock 互斥保护，推送失败自动按 `1m -> 5m -> 15m -> 60m` 退避重试并支持死信手动重放（`POST /api/v1/monitor/outbox/{eventId}/retry`）；开启 `server.shutdown=graceful`（25s 优雅排空）。
   - **TOTP 双因素认证（MFA）与防篡改审计哈希链**：内置 RFC 6238 TOTP（6 位动态口令，兼容 Google / 微软 / 钉钉认证器，密钥密文存库，接口 `/api/v1/auth/mfa/setup|enable|disable`）；`hq_audit_logs` 逐条生成递增序号与 SHA-256 链式摘要，支持 `GET /api/v1/audit-logs/verify-chain` 一键校验历史审计完整性。

8. **弹性架构、密文外置对象存储与分布式链路追踪（P2）**
   - **PostgreSQL 读写分离路由（`AbstractRoutingDataSource` + `LazyConnectionDataSourceProxy`）**：Flyway 迁移固定走主库（`@FlywayDataSource`）；配置 `YQ_PG_REPLICA_URL` 后，`@Transactional(readOnly = true)` 的统计报表、EasyExcel/CSV 导出、单位分页及控制面查询自动路由至只读从库池（亦可通过 `DataSourceRoutingContext.executeOnPrimary(...)` 强制回主库强一致读）。
   - **Redis 高可用拓扑自适应**：自动识别 `standalone` / `sentinel` / `cluster` 三种模式，Bucket4j 限流器复用对应连接并上报当前拓扑。
   - **S3 / MinIO 密文文件外置存储（Flyway `V5`）**：支持 `YQ_VAULT_STORAGE_TYPE=s3`，通过 AWS SDK v2（轻量 `UrlConnectionHttpClient`）+ Resilience4j `s3Vault` 熔断/舱壁将非密钥密文文件（授权包/点卡包）以 AES-256-GCM 密文存入 MinIO/OSS/S3（签名私钥始终留在 PG `BYTEA`）；故障时自动平滑降级写 PG；提供 `POST /api/v1/vault/migrate-storage` 一键批量外置迁移。
   - **Micrometer Tracing + OpenTelemetry**：升级 `TraceIdFilter` 支持 W3C `traceparent`、`X-Trace-Id`、`X-Span-Id` 全链路透传与按需 OTLP 导出（`YQ_OTLP_EXPORT_ENABLED=true` + `MANAGEMENT_OTLP_TRACING_ENDPOINT`），默认不向未配置收集器发起网络请求。
   - **多副本 HA 部署蓝图**：提供 `Dockerfile`、`deploy/ha/nginx-hq-lb.conf` 与 `deploy/ha/docker-compose.ha.yml`（Nginx 负载均衡 + 双无状态副本 + PgBouncer + Redis Sentinel + MinIO + 可选 OTel Collector）。

## 构建与部署（Gradle + Docker）

### 1. 启动隔离的 PostgreSQL 16 与 Redis 7 容器

```bash
cd apps/hq-admin-server
cp .env.example .env && chmod 600 .env
# 编辑 .env 填入高强度 YQ_PG_PASSWORD、YQ_REDIS_PASSWORD 与 YQ_DB_ENCRYPTION_KEY（严禁提交到 Git）
docker compose --env-file .env up -d
```

### 2. 构建总部前端与 Spring Boot JAR

```bash
# 仓库根目录构建总部 SPA 至 src/main/resources/static/
bun run --filter @yq-edu/client build:hq

# 使用 Gradle 执行 JUnit 5 企业级全链路测试并打包可执行 JAR
cd apps/hq-admin-server
./gradlew clean test bootJar
```

### 3. 启动 Spring Boot 服务

```bash
set -a && source .env && set +a
java -Xms128m -Xmx512m -jar build/libs/yq-hq-admin-server.jar
```
