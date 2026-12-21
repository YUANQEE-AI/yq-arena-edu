# 正式商业版发布、授权签发与客户交付手册

本文档说明如何将 **YQ Arena OS 教育版** 从开发环境构建为可面向学校/机构正式销售与交付的 Windows 商业软件。

---

## 一、商业版与开发演示版的核心差异

| 特性 | 正式商业版（安装包默认 `YQ_MODE=production`） | 开发演示模式（`pnpm dev` / `pnpm start`） |
|---|---|---|
| **运行依赖** | **零依赖**（Tauri 2 + 系统 WebView2 + 进程内纯 Rust `yq-server`，零 `node.exe`） | 需本机 Node.js 22 + pnpm |
| **设备序列号** | 基于客户电脑 `MachineGuid` 确定性派生唯一 `YQSRV-XXXX-XXXX`，防跨机盗用 | 固定测试序列号 `YQSRV-24A7-0091` |
| **厂商签名密钥** | 客户安装包**仅内嵌 Ed25519 公钥**，严禁携带私钥 | 本地自动生成测试密钥对 |
| **初始登录与激活** | 首次运行生成随机高熵一次性初始密码，强制走首次设置向导修改密码（≥8 位）并导入正版 `.yqlic.json` | 预置 `admin/admin123`、`teacher/teacher123` 与演示班级 |
| **演示后门与提示** | **彻底移除**（测试学校切换、`sample_packages` 体验包接口均返回 `403`；隐藏模拟机位、模拟断网与测试账号提示） | 开放测试快捷体验 |

---

## 二、厂商侧发布与签发流程（元企科技内部执行）

### 1. 生成并离线妥善保管厂商 Ed25519 主密钥对（仅首次或密钥轮换时执行）
```bash
pnpm tools:keygen
```
- 私钥保存在 `vendor-secrets/vendor_ed25519_private.pem`（已加入 `.gitignore`，严禁上传仓库或随安装包分发，建议离线加密备份）。
- 公钥自动写入 `apps/server/src/vendor-public-key.ts` 并编入商业版安装包。

### 2. 一键构建 Windows 正式商业安装包与校验清单
```bash
pnpm release:win
```
该命令自动完成：
1. 导出课程目录与预计算结果至 `apps/desktop-tauri/crates/yq-server/assets/catalog-bundle.json`；
2. 全量编译共享内核、仿真引擎、课程库、服务端与前端界面（`VITE_DESKTOP_BUILD=1` 相对路径）；
3. 编译 Win32 底层守护助手至 `apps/desktop-tauri/src-tauri/resources/native/yq-system-guard.exe`；
4. 构建生成 `apps/desktop-tauri/target/release/bundle/nsis/YQ Arena 具身智能教育实训平台_2.0.0_x64-setup.exe`（约 14.3 MB），执行零私钥/零测试授权/零 `node.exe` 安全审计并生成 `SHA256SUMS.txt`。

> **可选：Windows 正版代码签名（消除 SmartScreen 未知发布者提示）**  
> 在 Tauri 2 配置与构建机中配置 Authenticode 签名证书（`signtool`）后执行 `pnpm release:win`，即可对主程序与 NSIS 安装器完成签名。

### 3. 为购买或试用的客户签发专属离线授权文件（`.yqlic.json`）
客户安装并打开软件后，在首页/向导页复制其电脑唯一**设备序列号**（如 `YQSRV-8F3A-C219`）发给元企运营，运营使用离线签发工具生成绑定该机器的授权文件：

```bash
# 签发 40 席位正式商业授权（1 年服务期）
pnpm tools:issue -- --serial YQSRV-8F3A-C219 --school "深圳南山科技实验小学" --venue "科创实验室 1" --seats 40 --teachers 3 --packs "PACK-BASE-1.0,PACK-SCN-PARK-1.0,PACK-BOT-MICRODUCK-1.0,PACK-BOT-FENGHUOLUN-1.0"

# 或签发 30 天限时评估试用授权
pnpm tools:issue -- --serial YQSRV-8F3A-C219 --school "某试点学校" --seats 20 --teachers 1 --trial-days 30

# 查看历史签发审计台账
pnpm tools:ledger
```

---

## 三、客户侧安装与部署方式（无需安装 Node.js / Git / 无需外网）

同一份安装包 `YQ Arena 具身智能教育实训平台_2.0.0_x64-setup.exe` 支持两种交付场景：

1. **单机一体版 / 教师主机（默认模式）**
   - 双击安装包向导安装，或执行 `"YQ Arena 具身智能教育实训平台_2.0.0_x64-setup.exe" /S`。
   - 首次打开自动在进程内拉起纯 Rust 校内服务器（监听 `0.0.0.0:8780` 与 UDP `41234`），默认注册开机自动启动。
   - 管理员按向导输入首次一次性初始化密码（界面支持本机一键读取，同时写入 `%APPDATA%\ai.yuanqee.arena.edu\server-data\FIRST_RUN_SETUP_PASSWORD.txt`，激活完成后自动销毁），设置管理员密码并导入 `.yqlic.json` 即刻激活。
   - 激活后，同局域网其他学生机既可直接用桌面浏览器访问 `http://<教师主机IP>:8780`（由内置 `AssetResolver` 直接提供静态前端），也可安装桌面客户端自动发现连接。

2. **机房 20–40 台学生机（纯客户端模式）**
   ```bat
   "YQ Arena 具身智能教育实训平台_2.0.0_x64-setup.exe" /S /CLIENTONLY
   ```
   - 不启动本地服务端，开机自启后自动通过 UDP 41234 发现教室主机并上报本机物理网卡 MAC 自动入座。
   - 如需关闭开机自启动，可追加 `/NOAUTOSTART` 参数；也可随时在客户端首页右上角「服务器地址设置」中切换部署模式或开机自启开关。
