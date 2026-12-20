# YQ Arena OS 教育版 · 总部多单位云端授权与控制服务 (`yq-hq-admin-server`)

基于 **Spring Boot 3.4 + Java 21 + Gradle 8.11 + Docker PostgreSQL 16** 构建的云端多单位授权与远程控制后台，独立部署于 `/hq-admin/`，采用**全密文入库**架构确保数据库与数据文件非明文落盘。

## 核心能力与安全加密架构

1. **Docker 独立 PostgreSQL 16 非明文加密存储**
   - 容器配置见 [docker-compose.yml](./docker-compose.yml)（默认绑定 `127.0.0.1:15432`，自动启用 `pgcrypto` 扩展）。
   - **字段级透明加密**：通过 `DbEncryptionEngine` + JPA `EncryptedStringConverter`，从环境变量 `YQ_DB_ENCRYPTION_KEY`（PBKDF2-HMAC-SHA256 120,000 次迭代）派生 4 组独立 256 位子密钥，所有业务敏感字段（学校名、序列号、联系人、电话、授权与点卡 JSON、公告、审计详情等）均以 **AES-256-GCM**（随机 96 位 IV + 128 位认证标签，`ENC:v1:...`）密文写入 PostgreSQL。
   - **盲索引查询**：登录账号、单位编码、设备序列号同时生成 **HMAC-SHA256** 盲索引列，保证数据库无明文的同时支持 O(1) 精确索引查询。
   - **密文数据文件库 (`hq_encrypted_files`)**：数字签名私钥、公钥、签发授权凭证及点卡凭证均经 AES-256-GCM 加密为 `BYTEA` 存入 PostgreSQL，**宿主机磁盘零明文密钥或数据文件**；私钥禁止经接口下载。
2. **云端远程控制中心（`/api/v1/control/**` & `/api/v1/online/**`）**
   - 支持单校或全网批量派发云控指令：远程推送最新授权、同步课程包、远程锁定/解除锁定服务、下发/清除全校公告、强制心跳巡检。
   - 校内节点通过 `YQ_HQ_API_URL` 自动定时心跳（或由教师端手动触发）拉取待执行指令、本地生效并上报执行回执。

## 构建与部署（Gradle + Docker）

### 1. 启动加密 PostgreSQL 容器

```bash
cd apps/hq-admin-server
cp .env.example .env && chmod 600 .env
# 编辑 .env 填入高强度 YQ_PG_PASSWORD 与 YQ_DB_ENCRYPTION_KEY（切勿提交到 Git）
docker compose --env-file .env up -d
```

### 2. 构建总部前端与 Spring Boot JAR

```bash
# 仓库根目录构建总部 SPA 至 src/main/resources/static/
pnpm --filter @yq-edu/client build:hq

# 使用 Gradle 执行 JUnit 5 密文与云控集成测试并打包可执行 JAR
cd apps/hq-admin-server
./gradlew clean test bootJar
```

### 3. 启动 Spring Boot 服务

```bash
set -a && source .env && set +a
java -Xms128m -Xmx512m -jar build/libs/yq-hq-admin-server.jar
```
