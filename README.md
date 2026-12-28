# YQ Arena OS 具身智能教育实训平台（V2.0）

珠海元企科技有限公司面向中小学及初高中信息科技 / 科创教室打造的具身智能教育实训平台。平台支持**纯浏览器零安装**与 **Windows Tauri 2 桌面客户端（内置纯 Rust 服务端，零 `node.exe`）** 双端运行，覆盖默认 45 席（可扩展至 90 席）整班并发教学、教室大屏展演、四大商业授权模式与总部多单位云控闭环。

## 一、系统形态与核心能力

| 模块 | 覆盖范围 | 关键亮点 |
|---|---|---|
| **学生端（`/pupil` · 引导模式）** | `ST-01` ~ `ST-16` | 机位自动识别与无键盘 4 位班级码触控入座；离线点读任务卡；Google Blockly 白名单积木（撤销/重做/运行高亮）；**「看 · 感知 / 想 · 决策 / 动 · 执行」机器人大脑实时状态灯**；Three.js + Spark.js 3D 视窗（跟随、俯视、近看、自由四种视角、前置相机真实拍照、碰撞标注、自动 2D Canvas 降级）；**逐块单步调试**；**Python 语法着色双视图（点击代码行双向定位积木 + 一键复制）**；最近三次参数对比与 PNG 成果海报导出；双 3D 同步回放；第四档评分权重调节（总和 100%）；提交后进入**课堂复盘与课后测验闭环**；IndexedDB 零姓名离线暂存与断网补传；版本热更新静默提示条 |
| **教师端（`/teacher` · 科创档）** | `TE-01` ~ `TE-19` | 防爆破登录、班级管理与学期归档、`.xlsx` 花名册模板与逐行校验导入（`E110`）、拖拽式 **45 席默认 / 最高 90 席**座次表（支持隐藏姓名与打印）、48 单元课程库检索与学生视角预览、分档实验编排与校园专属场景切换、WebSocket 实时课堂看板、无视频流确定性 3D 投屏重放、FIFO 举手求助队列、全班/单座锁屏·黑屏·键鼠管控（Windows 桌面端联动系统级守护 `yq-system-guard.exe` 防脱离）、作品退回、量规评价与 PDF/Excel/CSV 导出、研学与 430 课后批次运维 |
| **教室大屏展演（`/showcase`）** | 教室播控大屏 | 全屏深色播控视图、45–90 席实时热力矩阵与极速 Top 3 榜单、优秀/选中作品无视频流 3D 轨迹轮播与同步 Python 执行高亮、达成庆祝动效与求助席位一键定位 |
| **校内管理端（`/admin`）与商业授权** | `SV-01` ~ `SV-18` · `IF-01` ~ `IF-31` | 首次设置向导（`SV-02`）；支持 **EDU-H1（永久买断） / EDU-S1（年租订阅） / EDU-Y1（研学与 430 计次点数） / DEMO-KIT（90 天便携演示盒）** 四类 Ed25519 签名授权，以及离线点数充值包（`.yqvoucher.json`，防重放 `E407`、零余额拦截 `E406`、防篡改 `E408`）、课程包（`.yqpack.json`）与更新包（`.yqupd.json`，预备份与失败自动回滚 `E404`）；机位登记与机房策略工具包下载；AES-256-GCM 加密备份（`.yqbak`）与零 PII 脱敏诊断包（`.zip`）；支持**纯离线局域网**与**总部云控在线同步**双模运行 |
| **总部多单位云控台** | `apps/hq-admin-server` & `apps/client/src/hq/` | Java Spring Boot 总部总控服务，支持多校设备在线心跳监控、云端签发/续期/下发授权与点数充值包、课程包分发、TOTP 双因素认证与全链路审计日志 |
| **课程库与 50Hz 确定性仿真引擎** | `packages/curriculum` & `packages/sim-engine` | 基础课程库 24 个 P0 单元 + 3 套扩展课程包（公园巡检、YQ MicroDuck、YQ 风火轮）+ 校园专属场景 = **48 个可运行单元 / 8 套场景**；纯 CPU 50Hz 固定步长确定性运动学引擎（Mulberry32 种子 PRNG，1×/2×/4× 判定一致，10 次重复误差 `0.0000m`）、SO-101 机械臂解析逆运动学、独立碰撞检测模块与 `ISimulationBackend` 扩展抽象层 |
| **桌面端与双服务端架构** | `apps/desktop-tauri` & `apps/server` | Windows 分别提供 **YQ Arena 教师端**和**YQ Arena 学生端**。教师端运行内置 Rust Axum 校内服务，学生端连接教师主机。两端支持同机安装及 `/S`、`/NOAUTOSTART`。网页校端可通过 **Node 22 + Fastify 5 + `node:sqlite`** 或 Docker 部署。 |

## 二、仓库目录结构

```text
yq-arena-os-edu/
├── apps/
│   ├── client/                   # React 19 + Vite 6 + Tailwind v4 统一前端
│   │   └── src/
│   │       ├── api/              # HTTP/WS 客户端、IndexedDB 离线缓存、Tauri 2 桥接
│   │       ├── blockly/          # Google Blockly 积木编辑器封装
│   │       ├── components/       # 通用外壳、登录、确认弹窗、语音设置等组件
│   │       ├── hq/               # 总部多单位云控台前端（登录、弹窗、监控与业务 Tab）
│   │       ├── pages/
│   │       │   ├── admin/        # 管理端模块化拆分（向导 / 授权云控 / 教师机位 / 运维）
│   │       │   ├── showcase/     # 教室大屏展演模块化拆分（登录门禁 / 席位矩阵 / 主播控台）
│   │       │   ├── student/      # 学生端模块化拆分（任务卡、工作区、仿真控制、回放、提交）
│   │       │   ├── teacher/      # 教师端模块化拆分（课堂总控、班级座次、课程库、备课、档案）
│   │       │   ├── LandingPage.tsx
│   │       │   └── ShowcaseDashboard.tsx  # 兼容重导出入口
│   │       ├── sim3d/            # Three.js / Spark.js 3D 视窗、sim-math 与 2D 降级画布
│   │       ├── styles/           # Tailwind v4 样式分层（5 个模块由 index.css 统一引入）
│   │       └── utils/            # 设备守卫、离线语音 TTS、音效、多语言与报告导出
│   ├── desktop-tauri/            # Windows 桌面端（Tauri 2 + 纯 Rust 内置服务端，零 node.exe）
│   │   ├── crates/yq-server/     # 纯 Rust Axum 校内服务端（db / routes 分层）
│   │   ├── native/               # Win32 底层键鼠/黑屏守护源码 (win-system-guard.cs)
│   │   └── src-tauri/            # Tauri 2 壳、IPC 命令、NSIS hooks 与自启动看门狗
│   ├── server/                   # Node 22 + Fastify 5 校内/云端服务端（db 门面与 5 个子模块）
│   ├── hq-admin-server/          # Java Spring Boot 总部多单位总控后端
│   └── tools/                    # Ed25519 授权签发与课程单元一致性校验 CLI
├── packages/
│   ├── shared/                   # Zod Schema、错误码 E101–E501、积木/机型目录与 Python 生成
│   ├── sim-engine/               # 50Hz 确定性运动学、碰撞检测、IK 与一致性校验引擎
│   └── curriculum/               # 48 课程单元与 8 场景定义（单点真相源）
├── deploy/                       # Windows 机房系统策略脚本与 Ubuntu 部署配置
├── scripts/                      # 跨端构建、目录导出、守护助手编译与 release-win 审计脚本
├── tests/                        # 设备守卫、跨端桥接、仿真一致性与 Rust Parity E2E 测试
└── docs/                         # 架构、商业发布、机房部署、开源许可与图文手册
```

## 三、环境要求与快速启动

### 环境要求
- **Node.js** `>= 22.13.0`（Node 服务端使用内置 `node:sqlite`）
- **Bun** `>= 1.4.0`（Workspaces 依赖管理与脚本执行）
- 如需本地编译 **Tauri 2 Windows 桌面客户端**，另需 **Rust 工具链**（`cargo` / `rustc`）与 **Windows WebView2** 运行时

### 常用启动命令

```bash
cd yq-arena-os-edu

# 1. 安装依赖
bun install

# 2. 全量编译（shared / sim-engine / curriculum / server / client / tools）
bun run build

# 3. 启动单进程校内服务器（同时托管 API、WebSocket 与已构建客户端）
bun run start
# 默认访问 http://127.0.0.1:8780

# 开发热更新模式（前后端并行，浏览器访问 http://127.0.0.1:5173）
bun run dev

# 测试出厂首次设置向导模式（SV-02，一次性初始密码 YQ-INIT-2027，跨平台兼容）
bun run dev:server:fresh

# Windows Tauri 2 + 纯 Rust 内置服务端桌面客户端
bun run desktop:install     # 首次安装 Tauri 2 CLI 依赖
bun run dev:desktop         # 启动前端热更新 + Tauri 2 桌面端（内置纯 Rust 服务端）
bun run release:win         # 在 apps/desktop-tauri/dist-installers 生成教师端、学生端安装包与 SHA256SUMS.txt
bun run start:desktop       # 启动已构建的 Release 教师端（yq-arena-desktop.exe）

# 容器部署（根目录已提供 Dockerfile 与 docker-compose.yml）
docker compose up -d
```

### 门户入口与默认演示账号

| 入口路径 | 说明 |
|---|---|
| `/` | 平台统一首页与角色入口 |
| `/pupil` | 学生端（默认自动识别 `07 号座位`，进行中课堂班级码 **`2027`**） |
| `/teacher` | 教师端（默认账号 `teacher` / `teacher123`） |
| `/showcase` | 教室大屏展演（使用教师或管理员账号登录） |
| `/admin` | 校内管理端（默认账号 `admin` / `admin123`） |

管理端授权页内置真实 Ed25519 签名测试包，可一键验证 **45 席 / 90 席 EDU-H1**、**EDU-S1 年租（生效/到期）**、**EDU-Y1 计次授权与离线充值包**、**DEMO-KIT 演示盒**，以及 `E401`（签名篡改/序列号不符）、`E403`（超服务期）、`E404`（升级失败自动回滚）、`E302`（版本不兼容）等验收场景。

## 四、测试、静态检查与内部工具

```bash
# 全工作区 TypeScript 严格类型检查
bun run typecheck

# 运行 Vitest。若要覆盖 Rust 跨端测试，先构建 yq-server
cargo build --locked --manifest-path apps/desktop-tauri/Cargo.toml -p yq-server
bun run test

# 在临时校端和本机 Chrome 中验证备课、实训、退回重交、大屏、断线补传、复盘、评价、导出和 WebGL 恢复
# 修改代码后先更新网页产物。使用 Edge 时设置环境变量 YQ_BROWSER=msedge
# 需要保留各阶段截图时设置环境变量 YQ_TEST_SCREENSHOTS=out/verification
bun run build
bun run test:classroom        # 网页校端
bun run test:classroom:rust   # 运行同一组浏览器测试，改用本地 Rust 调试服务

# Rust 桌面端与内置服务端静态检查及测试
cd apps/desktop-tauri
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd ../..

# 内部课程准入与一致性校验工具
bun run tools:validate-units     # Schema、安全/课标/版权与低年级字表检查
bun run tools:consistency        # 48 单元 × 10 次重复确定性与对照校验

# 内部授权与充值包签发 CLI
bun run tools:issue-samples      # 生成签名测试授权/充值/更新示例包
bun run tools:keygen             # 生成厂商 Ed25519 密钥对
bun run tools:issue              # 签发授权文件 (.yqlic.json)
bun run tools:voucher            # 签发离线充值包 (.yqvoucher.json)
bun run tools:ledger             # 查看签发追溯台账
```

课堂流程测试会新建独立的临时数据库，使用本机回环地址和随机端口。`tests/classroom-contract.ts` 在两套服务端验证相同的交卷、测验、归档和评价规则，包含 45 个模拟席位的并发测试。浏览器用例使用独立的师生页面，模拟消息丢失和部分上传失败。两组测试都不会操作正在授课的数据库。

升级已有校端时，启动程序会为 `works` 增加 `synced_after_end` 和 `revision_note`。建议先按学校备份流程留存一份副本，服务端与客户端同步升级。旧作品保持原有提交状态，旧记录无法追溯区分当时的手动提交与课后补传。

## 五、交付与参考文档

### 三端图文使用手册
- [使用说明总索引与错误码速查](./docs/manuals/README.md)
- [学生端使用说明](./docs/manuals/STUDENT_MANUAL.md)
- [教师端使用说明](./docs/manuals/TEACHER_MANUAL.md)
- [管理员端使用说明](./docs/manuals/ADMIN_MANUAL.md)

### 架构、发布与合规文档
- [ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 组件选型依据、系统分层与代码目录结构
- [COMMERCIAL_RELEASE.md](./docs/COMMERCIAL_RELEASE.md) — 商业发布、打包审计与交付说明
- [LAB_DEPLOYMENT.md](./docs/LAB_DEPLOYMENT.md) — 机房镜像静默安装与还原卡外置缓存手册
- [API_IF01_IF31.md](./docs/API_IF01_IF31.md) — 逻辑接口 `IF-01` ~ `IF-31` 映射表
- [OSS_LICENSES.md](./docs/OSS_LICENSES.md) — 开源组件、机型模型与离线语音包许可证清单
- [secondary-virtual-lab-curriculum.md](./docs/secondary-virtual-lab-curriculum.md) — 初高中虚拟仿真课程体系说明
- [CHANGELOG.md](./CHANGELOG.md) — 版本演进与变更日志
