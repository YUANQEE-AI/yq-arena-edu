# 开源组件与机型模型许可证清单（NF-09）

本清单用于学校进校准入与软件著作权登记配套交付。所有第三方运行时组件均采用商用友好的宽松开源许可证（MIT / Apache-2.0 / ISC），不含 GPL / AGPL 传染性依赖。

## 一、核心开源软件组件

| 组件名称 | 版本范围 | 许可证 | 用途 | 所在模块 |
|---|---|---|---|---|
| **Google Blockly** (`blockly`) | `^11.2.2` | Apache-2.0 | 图形化积木编程编辑器与本地化 `media` 图标资产 | `apps/client` |
| **Three.js** (`three`) | `^0.188.0` | MIT | 轻量 3D 场景与机器人 WebGL 渲染视窗 | `apps/client` |
| **Spark.js** (`@sparkjsdev/spark`) | `2.5.0` | MIT | 按需加载的高斯溅射植被、光效和实景渲染 | `apps/client` |
| **React / React DOM** | `^19.0.0` | MIT | 统一客户端界面框架 | `apps/client` |
| **Tailwind CSS** | `^4.1.3` | MIT | 原子化设计令牌与响应式/打印样式 | `apps/client` |
| **Lucide React** | `^0.487.0` | ISC | 矢量图标库（配合文字满足 WCAG 2.1 AA） | `apps/client` |
| **idb** | `^8.0.2` | ISC | IndexedDB 封装（学生端零姓名离线草稿与补传队列） | `apps/client` |
| **Fastify** 及官方插件 (`cors`/`websocket`/`multipart`/`static`) | `^5.2.1` | MIT | 校内预装服务器 HTTP/WebSocket 服务 | `apps/server` |
| **Node.js (`node:sqlite`, `node:crypto`, `node:dgram`)** | `>=22.13.0` | MIT | 服务端运行时、SQLite 持久化、Ed25519/scrypt/AES-256-GCM 加密与 UDP 发现 | `apps/server` |
| **ExcelJS** | `^4.4.0` | MIT | `.xlsx` 花名册模板/解析导入与成绩导出（兼容 Office/WPS） | `apps/server` |
| **JSZip** | `^3.10.1` | MIT / GPL-3.0 双许可（按 MIT 选用） | 脱敏诊断包 `.zip` 离线打包 | `apps/server` |
| **Zod** | `^3.24.2` | MIT | 任务描述/程序/授权文件运行时 Schema 校验 | `packages/shared` |
| **Vite / TypeScript / Vitest** | 开发期工具 | MIT / Apache-2.0 | 构建、类型检查与自动化测试 | `devDependencies` |
| **Playwright Core** (`playwright-core`) | `1.66.1` | Apache-2.0 | 课堂流程回归测试，使用本机 Chrome 或 Edge | `devDependencies` |
| **Tauri 2** (`tauri`, `tauri-plugin-single-instance`) | `^2.5` | MIT / Apache-2.0 | Windows 桌面壳封装（基于系统 WebView2）与 NSIS 静默安装包 | `apps/desktop-tauri/src-tauri` |
| **Rust 生态** (`axum`, `rusqlite`, `ed25519-dalek`, `scrypt`, `aes-gcm`, `rust_xlsxwriter`, `calamine`, `zip`, `reqwest`) | 见 `Cargo.lock` | MIT / Apache-2.0 | 内嵌纯 Rust 校内服务端（零 `node.exe`） | `apps/desktop-tauri/crates/yq-server` |

## 二、物理仿真与离线语音引擎（预留/配套）

| 组件 | 许可证 | 当前一期状态与合规说明 |
|---|---|---|
| **MuJoCo**（二期/内部完整仿真对照） | Apache-2.0 | 一期学生端运行自研纯 CPU 确定性内核（`LightweightKinematicBackend`）；通过 `ISimulationBackend` 抽象层预留内部/二期 MuJoCo 完整仿真接入，Apache-2.0 商用允许。 |
| **离线语音合成与预录语音包（TTS）** | 静态 MP3 本地资产 + 系统内置 / 可选 Sherpa-ONNX (Apache-2.0) | 运行时 **100% 本地离线播放**（零外网请求，零 GPL/AGPL 运行时依赖）：优先播放单元包 `assets.tts_audio` 与内置静态离线人声包（`apps/client/public/audio/tts/`，含 `manifest.json` 映射）；未命中或手动切换时回退至本机离线操作系统语音引擎（Windows SAPI5 / macOS AVSpeechSynthesizer），并自动过滤机械/搞怪音色。**商用交付提示**：当前演示语音包由开发期脚本 `apps/tools/src/generate-tts-pack.py` 预生成，仅供原型演示与内部验收；正式进校商用发布前，请使用商用授权语音服务（Azure AI Speech / 阿里云 / 科大讯飞）、开源 Apache-2.0 模型（Sherpa-ONNX + Kokoro-82M-v1.1-zh）或真人教师棚录音频按同一 `manifest.json` 格式替换。 |

## 三、机器人机型模型知识产权核查备注（表 15-1 风险应对）

| 机型编号 | 名称 | 一期几何资源来源 | 商用替换外部网格前核查事项 |
|---|---|---|---|
| `QUAD-GO2` | 四足机器人（参考宇树 Go2 尺寸） | 本项目自研程序化低多边形 3D 几何体 | 如替换为 Unitree 官方 URDF/STL/DAE 网格，须核对 `unitree_ros` 对应仓库 BSD-3-Clause 许可与商标使用边界 |
| `ARM-SO101` | 桌面机械臂（参考 SO-101 尺寸） | 本项目自研程序化低多边形 3D 几何体 | 如替换为 TheRobotStudio SO-ARM100/101 CAD/URDF 模型，须核对 Apache-2.0 许可声明 |
| `BIPED-MICRODUCK` | YQ MicroDuck 双足机器人（P1） | 本项目自研程序化低多边形 3D 几何体 | 如参考开源双足外观设计，商用交付前须完成开源协议与外观专利核查 |
| `WHEEL-FHL` | YQ 风火轮双轮机器人（P1） | 元企科技自研程序化几何体 | 自研自有知识产权 |
