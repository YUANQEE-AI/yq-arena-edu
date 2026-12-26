# 组件选型依据与系统架构说明（ARCHITECTURE）

## 一、选型原则

依据《YQ Arena OS 教育版一期 PRD V1.0》第十章非功能需求与学校机房现状，所有组件均严格满足以下硬约束：
1. **100% 离线局域网运行（`NF-06`）**：禁止依赖任何公网 CDN、在线字体、云端 TTS 或外网图标（已将 `blockly/media` 全部本地打包至 `/blockly-media/`）。
2. **低配集显友好（`NF-01` / `NF-02`）**：在 Windows 10/11、i5-8 代、8GB 内存、Intel UHD 620 集显下达到 ≥ 30 FPS。
3. **跨机器严格确定性（`RT-03`）**：同一任务描述、程序、参数与种子，在学生机、教师投屏（无视频流 `TE-14`）与一致性测试中完全一致。
4. **零原生编译痛点与高可靠私有化交付（`SV-01` / `SV-09`）**：避免校内服务器因 C++ ABI 差异升级失败。
5. **商用友好开源许可（`NF-09`）**：全部选用 MIT / Apache-2.0 / ISC 协议组件，无 GPL 传染风险。

## 二、核心组件选型矩阵

| 能力域 | 选用组件 | 协议 | 选型理由（对比替代方案） |
|---|---|---|---|
| **Monorepo 管理** | Bun Workspaces + TypeScript 5.8 | MIT / Apache-2.0 | 严格依赖隔离、极速依赖安装与脚本执行，前后端与仿真内核直接共享 Zod Schema 与确定性引擎代码 |
| **前端框架与样式** | React 19 + Vite 6 + Tailwind CSS v4 + Lucide | MIT / ISC | 构建极快（~1.6s），无运行时样式开销；支持静态单包托管于校内服务器 |
| **图形化积木编辑器** | **Google Blockly v11 (`zelos` 渲染器)** | Apache-2.0 | PRD `NF-09` 明确点名；内置 60 步撤销/重做、拖拽吸附、高亮 API 与自定义主题；所有 `media` 资产已本地化 |
| **3D 轻量仿真视窗** | **Three.js r188 (WebGL2) + Spark.js 2.5.0 + 2D Canvas 降级** | MIT | 使用程序化 PBR 几何体和实例化细节，按需加载高斯溅射。仿真引擎和两种画布共用场景点位与碰撞体，3D 支持前置相机截图。 |
| **确定性物理与运动学内核** | **自研 `packages/sim-engine` (50Hz 固定步长) + `ISimulationBackend` 抽象层** | 自研 | Mulberry32 种子 PRNG + 解析 3-DOF+腕部逆运动学 + 三圆-AABB 机身碰撞，误差 `0.0000m`；抽象层预留二期接入 MuJoCo WASM / 完整物理服务端 |
| **离线语音点读（TTS）** | 预录音频 (`tts_audio`) → 本地 `Web Speech API` (Windows SAPI5 / macOS) → Web Audio 柔和提示音 | 系统内置 | 零外网请求、零额外安装包体积；预留 Sherpa-ONNX / Piper 本地神经网络语音替换接口 |
| **学生机离线缓存** | IndexedDB (`idb`) | ISC | 30 秒 + 运行前自动保存；严格白名单字段，**绝不落盘学生姓名与学号（`NF-07`）** |
| **桌面客户端封装** | **Tauri 2 + WebView2 + 内嵌纯 Rust `yq-server` (NSIS)** | MIT / Apache-2.0 | 安装包约 14.3 MB、零 `node.exe`；支持 Windows `/S` 静默安装、非管理员权限 (`asInvoker`)、外置还原卡缓存目录 (`--cache-dir=D:\YQArenaCache`) 与真实网卡 MAC 读取 |
| **校内服务端** | **Fastify 5 + `@fastify/websocket`** | MIT | 吞吐高、内存低（20–40 并发远低于 16GB/60% CPU 红线 `NF-03`），原生支持 WebSocket 实时推送 |
| **持久化数据库** | **Node 22 内置 `node:sqlite` (WAL 模式)** | MIT | 零外部数据库进程与 C++ 原生编译依赖，WAL 模式抗断电；敏感学生姓名列与整库备份均用 **AES-256-GCM** 加密 |
| **密码与离线签名** | Node 内置 `node:crypto`（**scrypt + Ed25519 + AES-256-GCM + HMAC-SHA256**） | MIT | 零第三方加密库风险；Ed25519 离线签发授权/课程包/更新包，服务器仅持公钥防篡改 |
| **局域网服务发现** | Node 内置 `node:dgram` (UDP 41234 广播) + HTTP `/api/v1/discovery` | MIT | 同网段毫秒级自动发现，失败时弹窗退回手工输入（`E101`） |
| **表格与诊断包** | **ExcelJS** + **JSZip** | MIT | 完整支持 `.xlsx` 模板/导入/导出与 UTF-8 BOM `.csv`（兼容 Office 与 WPS）；JSZip 一键生成脱敏 `.zip` 诊断包 |
| **协议校验与测试** | **Zod** + **Vitest** | MIT | 任务描述/程序/授权文件运行时严格 Schema 校验；全量测试 1 秒内完成 |

## 三、总体分层架构

```mermaid
flowchart TB
  subgraph Client["统一客户端 apps/client (+ Tauri 2 桌面封装 & 内置纯 Rust 服务端)"]
    ST["学生端 W01–W06\nBlockly · 3D 视窗 · 离线点读"]
    TE["教师端 W07–W11\n班级/座次 · 课程库 · 备课 · 看板 · 档案"]
    AD["管理员 W12\n首次向导 · 授权 · 机位 · 备份 · 脱敏诊断"]
    IDB["IndexedDB 离线暂存\n(仅存座位/程序/参数，零姓名)"]
  end

  subgraph Core["共享内核 packages/*"]
    SH["@yq-edu/shared\nZod Schema · E101–E501 · 积木/机型目录 · Python 生成"]
    SIM["@yq-edu/sim-engine\nISimulationBackend · 50Hz 确定性引擎 · IK · 一致性比对"]
    CUR["@yq-edu/curriculum\n6 场景 · 24 P0 + 24 扩展单元 · 预训练回放 · 低年级字表"]
  end

  subgraph Server["校内预装服务器 apps/server (LAN Only)"]
    API["Fastify REST API (IF-01 ~ IF-31)\n+ WebSocket Hub (IF-05 / IF-08 / IF-09)"]
    UDP["UDP 41234 服务发现"]
    SEC["Ed25519 验签 · scrypt · AES-256-GCM"]
    DB["node:sqlite (WAL)\n姓名列加密 + 30天滚动 .yqbak 加密备份"]
  end

  subgraph Internal["元企内部工具 apps/tools"]
    LIC["yq-license-tool (SV-16)\nEd25519 私钥签发 + JSONL 台账"]
    UNIT["yq-unit-tool (CL-07/CL-08/RT-13)\n准入校验 + 低年级字表 + 一致性批量测"]
  end

  ST & TE --> SIM & CUR & SH
  ST --> IDB
  ST & TE & AD <-->|"HTTP / WS (校内局域网)"| API
  API --> SEC --> DB
  LIC -. "离线 .yqlic.json" .-> AD
  UNIT -. "离线 .yqpack.json" .-> AD
```

## 四、代码目录结构总览

```text
yq-arena-os-edu/
├── apps/
│   ├── client/                   # React 19 + Vite 6 + Tailwind v4 统一前端
│   │   └── src/
│   │       ├── api/              # HTTP/WS 客户端、IndexedDB 离线缓存、Tauri 2 桥接 (tauri-bridge.ts)
│   │       ├── blockly/          # Google Blockly 积木编辑器封装
│   │       ├── components/       # 通用外壳、登录、确认弹窗、语音设置等组件
│   │       ├── hq/               # 总部多单位云控管理台前端（含 HqLoginView / HqModals / 各业务 Tab）
│   │       ├── pages/
│   │       │   ├── admin/        # 管理端模块化拆分（types / SetupWizard / LicenseCloudTab / TeachersSeatsTab / OpsTabs / AdminPortal）
│   │       │   ├── showcase/     # 教室大屏展演模块化（types / ShowcaseLoginGate / ShowcaseSeatMatrix / ShowcaseDashboard）
│   │       │   ├── student/      # 学生端模块化拆分（任务卡、WorkspaceHeader、SimControlsBar、ParamSliders、回放、提交、弹窗）
│   │       │   ├── teacher/      # 教师端模块化拆分（课堂总控、班级/座次、课程库、备课、档案、研学运维）
│   │       │   ├── LandingPage.tsx
│   │       │   └── ShowcaseDashboard.tsx  # 兼容重导出入口
│   │       ├── sim3d/            # Three.js / Spark.js 3D 视窗（含 sim-math / FallbackCanvas2D / 机器人与场景贴图）
│   │       ├── styles/           # Tailwind v4 样式分层（base-blockly / landing-auth / controls-layout / studio-components / showcase-motion）
│   │       └── utils/            # 设备守卫、离线语音 TTS、音效、多语言、学习档案导出
│   ├── desktop-tauri/            # Windows 桌面端（Tauri 2 + 纯 Rust 内置服务端，零 node.exe）
│   │   ├── crates/yq-server/     # 纯 Rust Axum 校内服务端（可独立运行或进程内嵌入）
│   │   │   └── src/
│   │   │       ├── db/           # SQLite 模块化（schema / seed / config_license / backup / classroom / metering）
│   │   │       └── routes/       # 路由层（含 admin/{mod,license_cloud,teachers_seats,ops}.rs）
│   │   ├── native/               # Win32 底层键鼠/黑屏守护源码 (win-system-guard.cs)
│   │   └── src-tauri/            # Tauri 2 壳、IPC 命令、AssetResolver、NSIS hooks 与自启动/防强杀看门狗
│   ├── server/                   # Node 22 + Fastify 5 校内/云端服务端
│   │   └── src/db/               # SQLite 模块化（schema / seed / backup / classroom / metering；db.ts 为外观门面）
│   ├── hq-admin-server/          # Java Spring Boot 总部多单位总控后端（分层解耦）
│   │   └── src/main/java/cn/yuanqee/arena/hq/
│   │       ├── controller/       # 独立领域控制器（Auth / DashboardOrg / LicenseVoucher / Teacher / CoursePack / AuditLog / CloudControl / OnlineVerify / Analytics / Monitoring，零 Repository 耦合）
│   │       ├── service/          # 分域服务（AuditChain / LicenseVoucher / DeviceHeartbeat / VaultMaintenance / Organization / TeacherAndPack / AdminAuth / SystemMonitoring / AlertDispatch / RedisMiddleware / Crypto + 兼容门面 HqPlatformService）
│   │       ├── analytics/        # 多维统计查询引擎（AnalyticsReportService）与导出服务（AnalyticsExportService）分离
│   │       └── security/crypto/aop/util/  # AuthRequestContext、RBAC、TOTP、字段加密、幂等审计切面与 StringSupport
│   └── tools/                    # Ed25519 授权签发与课程单元一致性校验 CLI
├── packages/
│   ├── shared/                   # Zod Schema、错误码目录 E101–E501、积木/机型定义
│   ├── sim-engine/               # 50Hz 确定性运动学引擎（kinematic-backend / collision / ik / consistency）
│   └── curriculum/               # 48 课程单元与 8 场景定义（单点真相源）
├── deploy/                       # Windows 机房系统策略脚本（由 Rust 端 include_str! 内嵌兜底）与 Ubuntu 部署
├── scripts/                      # 跨端构建、目录导出、守护助手编译与 release-win 打包审计脚本
├── tests/                        # 跨端 URL/桥接、设备守卫、仿真一致性、Rust 服务端 E2E Parity 测试
└── docs/                         # 架构、商业发布、机房部署、开源许可与图文手册
```
