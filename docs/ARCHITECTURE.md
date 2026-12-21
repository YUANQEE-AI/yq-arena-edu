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
| **Monorepo 管理** | pnpm Workspaces + TypeScript 5.8 | MIT / Apache-2.0 | 严格依赖隔离、前后端与仿真内核直接共享 Zod Schema 与确定性引擎代码 |
| **前端框架与样式** | React 19 + Vite 6 + Tailwind CSS v4 + Lucide | MIT / ISC | 构建极快（~1.6s），无运行时样式开销；支持静态单包托管于校内服务器 |
| **图形化积木编辑器** | **Google Blockly v11 (`zelos` 渲染器)** | Apache-2.0 | PRD `NF-09` 明确点名；内置 60 步撤销/重做、拖拽吸附、高亮 API 与自定义主题；所有 `media` 资产已本地化 |
| **3D 轻量仿真视窗** | **Three.js (WebGL) + 自动 2D Canvas 降级** | MIT | 程序化低多边形 PBR 几何体，无需下载百 MB 级 `.glb` 资产，在集显下稳定 55–60 FPS；支持机器人前置相机真实截图 |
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
