# YQ Arena OS 教育版 · 总部多单位云端授权与控制服务 (`yq-hq-admin-server` v3.0)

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
   - **系统与服务实时监控大屏**：总管理端侧边栏「监控大屏」及一键全屏大屏（`https://edu.arena.yuanqee.cn/master/?tab=monitor&fullscreen=1`），实时采集 JVM/CPU/内存/磁盘、PostgreSQL 16（连接池/体积/每日加密备份）、Redis 7、API 流量链路及全国校端心跳态势（接口 `GET /master/api/v1/monitor/snapshot`）。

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
pnpm --filter @yq-edu/client build:hq

# 使用 Gradle 执行 JUnit 5 企业级全链路测试并打包可执行 JAR
cd apps/hq-admin-server
./gradlew clean test bootJar
```

### 3. 启动 Spring Boot 服务

```bash
set -a && source .env && set +a
java -Xms128m -Xmx512m -jar build/libs/yq-hq-admin-server.jar
```
