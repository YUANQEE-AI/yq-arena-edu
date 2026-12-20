# YQ Arena OS 教育版 · 总部多单位授权管理后台 (`yq-hq-admin-server`)

基于 **Spring Boot 3.4 + Java 21 + Gradle 8.11 + Spring Data JPA + SQLite** 构建的多单位集中授权管理服务端，部署在独立路径 `/hq-admin/` 下，统一管理所有联网学校与研学中心的单位建档、系统授权签发、计次点卡池、各校教师账号配额、课程包发布与全局安全审计。

## 核心架构与职责边界

- **总部多单位授权中心（本服务，独立路径 `/hq-admin/`）**
  - 合作单位 / 学校档案管理与设备硬件序列号绑定、在线心跳监控
  - 多单位正版授权集中签发、续期、扩容、吊销与数字签名离线授权凭证导出（支持 `EDU-H1` 买断、`EDU-S1` 年租、`EDU-Y1` 计次、`DEMO-KIT` 试点评估）
  - 计次点卡签发、全平台流水账本与余额查询
  - 各校教师账号管理（受各校授权教师名额约束）
  - 总部课程包发布与跨校批量追加授权（自动重签各校授权）
  - 全局操作审计日志检索与 CSV 导出
  - 校端在线心跳接口 `POST /hq-admin/api/v1/online/heartbeat`（供各校 `apps/server` 的 `POST /api/v1/license/sync-online` 实时核验）
- **隐私隔离边界**：总部后端仅保存单位、授权、点卡与课程包元数据，**不采集任何学生姓名、花名册、作品或课堂记录**。
- **校内端（`apps/server` + `apps/client`）**：原单校管理员中的本校机房运维（机位固定 IP / 浏览器认座、按学生合规删除、本校加密备份与恢复、诊断包与远程协助）已迁移至教师端「机房运维」页签。

## 构建与运行（Gradle）

### 1. 先构建总部管理前端静态产物

在仓库根目录执行：

```bash
pnpm --filter @yq-edu/client build:hq
```

该命令会将总部前端 SPA 打包至 `apps/hq-admin-server/src/main/resources/static/`（基础路径 `/hq-admin/`）。

### 2. 使用 Gradle 编译、测试并打包

```bash
cd apps/hq-admin-server
./gradlew clean test bootJar
```

- 集成测试：`HqAdminApplicationTests` 覆盖健康检查、总部登录、新建学校、签发授权、下载签名凭证、签发点卡、校端在线心跳与吊销复验全链路。
- 产出可执行 JAR：`build/libs/yq-hq-admin-server.jar`。

### 3. 本地或服务器运行

```bash
YQ_HQ_HOST=127.0.0.1 \
YQ_HQ_PORT=18790 \
YQ_HQ_DB_PATH=./data/hq-admin.db \
YQ_HQ_KEY_DIR=./data/keys \
java -Xms128m -Xmx512m -jar build/libs/yq-hq-admin-server.jar
```

默认测试管理员账号：`admin` / `admin123`（可通过环境变量 `YQ_HQ_DEMO_MODE=false` 关闭演示提示）。
