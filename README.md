# YQ Arena OS 教育版一期（V1.0）

珠海元企科技有限公司 · 科创教室引导模式、教师端、课程库、轻量仿真运行环境与校内预装服务器全栈实现（严格依据《YQ Arena OS 教育版一期 PRD V1.0》）。

## 一、核心特性覆盖

| 模块 | 覆盖范围 | 关键亮点 |
|---|---|---|
| **学生端（引导模式）** | `ST-01` ~ `ST-16`（含 P1 `ST-15`） | 机位 MAC 自动进入、无键盘 4 位班级码触控键盘、离线点读任务卡、Google Blockly 白名单积木（20+ 步撤销重做/运行高亮）、Three.js 3D 视窗（60 FPS、3 视角、真实相机拍照、碰撞红圈）、最近三次对比（改过参数橙色标出）、双 3D 同步回放、第四档评分权重调节（总和 100%）、Python 只读对照、全班暂停遮罩、IndexedDB 零姓名离线暂存与断网自动补传 |
| **教师端（科创档）** | `TE-01` ~ `TE-19`（含 P1 `TE-19`） | 账号防爆破锁定、班级管理与学期归档、Excel `.xlsx` 花名册模板与逐行校验导入（`E110`）、拖拽式 20/40 座次表（1–2 人/座、可只显示学号、可打印）、48 单元课程库检索（未开通显示“可另购”）、教案/课件查看与学生视角预览、实验编排（难度档参数上限/校园专属场景切换 `CL-09`）、实时 WebSocket 课堂看板、无视频流确定性 3D 投屏重放、FIFO 求助灯、全班清空前自动快照、作品退回、量规评价与 PDF/Excel/CSV 导出、研学批次 |
| **课程库与课程包** | `CL-01` ~ `CL-11`（含 P1 `CL-09`/`CL-10`） | 基础课程库 4 大标准场景 × **24 个 P0 单元**（精准匹配表 6-3：L1:6 / L2:10 / L3:4 / L4:4；附录 B `BASE-XQ-03` 参考程序实测 **48.02s / 92 分**）+ 3 个扩展课程包（公园巡检 8 单元、YQ MicroDuck 8 单元、YQ 风火轮 8 单元）= **48 个可运行单元** + 本校专属定制场景 |
| **轻量运行环境** | `RT-01` ~ `RT-14`（含 P1 `RT-14`） | 纯 CPU 50Hz 固定时间步确定性引擎（Mulberry32 种子 PRNG，1×/2×/4× 判定完全一致，10 次重复误差 `0.0000m`）、SO-101 机械臂解析逆运动学、`ISimulationBackend` 抽象层（已附 `MockFullSimBackend` 预留二期 MuJoCo 完整物理仿真） |
| **校内服务器与授权** | `SV-01` ~ `SV-18`，`IF-01` ~ `IF-31` | Node 22 内置 `node:sqlite` (WAL)、AES-256-GCM 学生姓名与 `.yqbak` 备份加密、Ed25519 离线授权/课程包/更新包签名校验（`E401`/`E403`/`E302`）、升级前自动备份与失败自动回滚（`E404`）、UDP 41234 局域网自动服务发现、20→40 席位并发控制（`E104`）、按学号级联彻底删除（`SV-18`）、零 PII 脱敏诊断包 `.zip`（`SV-12`）与指标导出（`SV-17`）、`IF-31` 二期训练队列预留接口 |
| **内部工具与桌面端** | `apps/tools` & `apps/desktop` | `yq-license-tool`（Ed25519 签发与 JSONL 追溯台账）、`yq-unit-tool`（Schema/准入/低年级字表/10 次重复确定性/一致性批量校验）、Electron Windows NSIS 静默安装封装（`/S`） |

## 二、快速启动

```bash
cd yq-arena-os-edu

# 1. 安装依赖
pnpm install

# 2. 全量编译（shared / sim-engine / curriculum / server / client / tools）
pnpm build

# 3. 启动单进程校内服务器（同时托管 API、WebSocket 与已构建客户端）
pnpm start
# 访问 http://127.0.0.1:8780

# 如需开发热更新模式（前后端并行，浏览器访问 http://127.0.0.1:5173）
pnpm dev

# 如需开发/运行 Windows/macOS Electron 桌面客户端
pnpm desktop:install     # 首次安装 Electron 依赖
pnpm dev:desktop         # 同步启动服务端 + 前端热更新 + Electron 桌面端
pnpm start:desktop       # 使用已构建本地离线包启动 Electron 桌面端（需先 pnpm build 且启动服务端）
pnpm desktop:pack:win    # 生成 Windows 免安装目录 apps/desktop/dist-installers/win-unpacked/
pnpm desktop:dist:win    # 生成 Windows NSIS 安装包 YQ-Arena-OS-Edu-Setup-1.0.3-x64.exe

# 如需测试出厂首次设置向导模式（SV-02，一次性初始密码 YQ-INIT-2027，跨平台兼容 Windows）
pnpm dev:server:fresh
```

### 默认演示账号与课堂
- **学生端**：默认自动识别 `07 号座位`（张同学、李同学），进行中课堂班级码 **`2027`**（`三年级（2）班 · 巡检三个点位`），右上角可切换模拟机位（含 `18 号` 旧版 `E501`、`19 号` 空座 `E105`、未登记电脑等）。
- **教师端**：`teacher` / `teacher123`
- **管理员**：`admin` / `admin123`（授权页内置 8 个真实 Ed25519 签名测试包，支持一键测试 40 席位全包解锁、`E401` 篡改拦截、`E403` 超服务期拦截、`E404` 升级回滚、`E302` 版本不兼容）。

## 三、测试与校验命令

```bash
# 运行全部 23 项 Vitest 自动化测试（仿真、课程、安全、授权、并发、隐私脱敏）
pnpm test

# 内部单元准入校验（Schema、安全/课标/版权、表 4-2 低年级字表与 ≤20 字检查）
pnpm tools:validate-units

# 内部一致性批量测试（48 单元 × 10 次重复确定性 + 模拟完整仿真对照）
pnpm tools:consistency

# 内部授权签发工具示例
pnpm tools:issue-samples
```

## 四、三端图文使用说明与交付文档

### 使用说明（含 26 张实机截图）
- [使用说明总索引与错误码速查](./docs/manuals/README.md)
- [学生端使用说明（引导模式 W01–W06）](./docs/manuals/STUDENT_MANUAL.md)
- [教师端使用说明（W07–W11 + 研学批次）](./docs/manuals/TEACHER_MANUAL.md)
- [管理员端使用说明（W12 + 首次设置向导 SV-02）](./docs/manuals/ADMIN_MANUAL.md)

### 架构、接口与合规文档
- [ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 组件选型依据与系统架构
- [OSS_LICENSES.md](./docs/OSS_LICENSES.md) — 开源组件、机型模型与离线语音包许可证清单（`NF-09`）
- [API_IF01_IF31.md](./docs/API_IF01_IF31.md) — 逻辑接口 `IF-01` ~ `IF-31` 映射表
- [LAB_DEPLOYMENT.md](./docs/LAB_DEPLOYMENT.md) — 机房镜像静默安装与还原卡外置缓存手册（`NF-05` / `CL-11`）
