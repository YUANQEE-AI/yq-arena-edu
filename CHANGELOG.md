# Changelog

All notable changes to **YQ Arena OS 教育版** are documented in this file.

## [v0.1.0] - 2026-12-17

### Added
- **Windows 商业化一体交付（零依赖独立安装包）**：
  - 通过 `esbuild` 将校内服务端打包为独立 `server.cjs`（内置 Node 22 + `node:sqlite`，客户机无需安装 Node.js / pnpm / Git），由 Electron 主进程守护运行（`apps/desktop/src/embedded-server.cjs`）。
  - 单安装包 `YQ-Arena-OS-Edu-Setup-1.0.3-x64.exe` 支持双模式交付：**校内主机 / 单机一体模式（默认，同局域网浏览器与桌面客户端均可连）**与**机房学生机纯客户端模式（`/S /CLIENTONLY`）**，并可在桌面设置内实时切换。
  - 新增 Windows 原生开机自动启动管理（[apps/desktop/src/auto-launch.cjs](apps/desktop/src/auto-launch.cjs) 与 [apps/desktop/build/installer.nsh](apps/desktop/build/installer.nsh)），安装默认写入 `HKCU\...\Run\YQArenaOSEdu`（免管理员权限），支持 `/NOAUTOSTART` 跳过、应用内开关实时切换、单实例防多开与卸载彻底清理。
  - 新增多分辨率 Windows 品牌图标 `apps/desktop/build/icon.ico` 及一键商业发布流水线 `pnpm release:win`（含私钥零泄漏安全审计与 `SHA256SUMS.txt` 生成）。
- **一机一码防盗版授权与商业生产模式隔离**：
  - 新增跨平台硬件设备序列号派生（[apps/server/src/machine-id.ts](apps/server/src/machine-id.ts)，Windows 基于 `MachineGuid` 确定性生成 `YQSRV-XXXX-XXXX`）。
  - 严格隔离厂商 Ed25519 公私钥：商业安装包仅内嵌只读验签公钥（[apps/server/src/vendor-public-key.ts](apps/server/src/vendor-public-key.ts)），私钥仅由离线工具 `pnpm tools:keygen` / `pnpm tools:issue` 管理（[docs/COMMERCIAL_RELEASE.md](docs/COMMERCIAL_RELEASE.md)）。
  - 商业生产模式（`YQ_MODE=production`）首次启动自动生成高熵随机一次性初始密码并在激活后自动销毁；禁用全部演示后门接口（`/api/v1/demo/school`、内置体验包下载/快捷导入返回 `403`），前端自动隐藏测试账号提示、测试学校切换、模拟机位与模拟断网入口；新增序列号一键复制与本地 `.yqlic.json` 文件选择器。
- **跨平台 Windows 开发脚本与自动化测试**：
  - 新增 `pnpm dev:desktop`、`pnpm start:desktop`、`pnpm desktop:install`、`pnpm desktop:pack:win`、`pnpm desktop:dist:win`、`pnpm release:win`、`pnpm tools:keygen`、`pnpm tools:issue`、`pnpm tools:ledger`，修复 `dev:server:fresh` 在 Windows PowerShell/CMD 下的跨平台执行问题。
  - 新增 [tests/desktop-and-web.test.ts](tests/desktop-and-web.test.ts)（7 项）与 [apps/server/tests/controls-and-crypto.test.ts](apps/server/tests/controls-and-crypto.test.ts)（10 项），覆盖桌面/网页双端地址解析、多网卡排序、Windows 开机自启命令格式化、AES-256-GCM 落盘加密与防篡改、scrypt/HMAC/Ed25519 验签、WebSocket 鉴权、课堂全链路实时控制、机器人运动与控制流仿真以及商业生产模式激活生命周期（全仓共 45 项 Vitest 测试全部通过）。

### Fixed
- 修复 Electron 打包后加载 `file://` 本地离线包时未配置服务器地址导致 API/WebSocket 请求异常与打包入口路径不匹配的问题，补齐打印弹窗 `setWindowOpenHandler` 支持。
- 修复 Windows 存在 Clash/FlClash/WSL/vEthernet 等虚拟网卡时局域网 IP 排序与物理 MAC 识别被虚拟网卡干扰的问题，增强 UDP 41234 本机回环 + 子网定向广播 + HTTP 回退探测。
- 修复学生端 W02 任务卡安全规则与步骤条文字截断、顶栏座号/姓名窄屏省略截断，以及 W03 Blockly 画布标题栏/复位按钮在窄桌面视口下折行与遮挡积木的问题。
- 修复服务端关闭或加密备份恢复期间 WebSocket 断开触发 `ERR_INVALID_STATE: database is not open` 的未捕获异常，加固未知课堂控制指令返回 `400` 及异常 scrypt 哈希解析防御。
