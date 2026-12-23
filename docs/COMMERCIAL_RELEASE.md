# 正式商业版发布、授权签发与客户交付手册

本文档说明如何将 **YQ Arena OS 教育版** 从开发环境构建为可面向学校/机构正式销售与交付的 Windows 商业软件。

---

## 一、商业版与开发演示版的核心差异

| 特性 | 正式商业版（安装包默认 `YQ_MODE=production`） | 开发演示模式（`bun run dev` / `bun run start`） |
|---|---|---|
| **运行依赖** | **零依赖**（Tauri 2 + 系统 WebView2 + 进程内纯 Rust `yq-server`，零 `node.exe`） | 需本机 Node.js 22 + Bun |
| **设备序列号** | 基于客户电脑 `MachineGuid` 确定性派生唯一 `YQSRV-XXXX-XXXX`，防跨机盗用 | 固定测试序列号 `YQSRV-24A7-0091` |
| **厂商签名密钥** | 客户安装包**仅内嵌 Ed25519 公钥**，严禁携带私钥 | 本地自动生成测试密钥对 |
| **初始登录与激活** | 首次运行生成随机高熵一次性初始密码，强制走首次设置向导修改密码（≥8 位）并导入正版 `.yqlic.json` | 预置 `admin/admin123`、`teacher/teacher123` 与演示班级 |
| **演示后门与提示** | **彻底移除**（测试学校切换、`sample_packages` 体验包接口均返回 `403`；隐藏模拟机位、模拟断网与测试账号提示） | 开放测试快捷体验 |

---

## 二、厂商侧发布与签发流程（元企科技内部执行）

### 1. 生成并离线妥善保管厂商 Ed25519 主密钥对（仅首次或密钥轮换时执行）
```bash
bun run tools:keygen
```
- 私钥保存在 `vendor-secrets/vendor_ed25519_private.pem`（已加入 `.gitignore`，严禁上传仓库或随安装包分发，建议离线加密备份）。
- 公钥自动写入 `apps/server/src/vendor-public-key.ts` 并编入商业版安装包。

### 2. 一键构建 Windows 正式商业安装包与校验清单
```bash
bun run release:win
```
该命令自动完成：
1. 导出课程目录与预计算结果至 `apps/desktop-tauri/crates/yq-server/assets/catalog-bundle.json`；
2. 全量编译共享内核、仿真引擎、课程库、服务端与前端界面（`VITE_DESKTOP_BUILD=1` 相对路径）；
3. 编译 Win32 底层守护助手至 `apps/desktop-tauri/src-tauri/resources/native/yq-system-guard.exe`；
4. 在 `apps/desktop-tauri/dist-installers` 生成 `YQ Arena 教师端_2.0.0_x64-setup.exe`、`YQ Arena 学生端_2.0.0_x64-setup.exe` 和 `SHA256SUMS.txt`。

> **可选：Windows 正版代码签名（消除 SmartScreen 未知发布者提示）**  
> 在 Tauri 2 配置与构建机中配置 Authenticode 签名证书（`signtool`）后执行 `bun run release:win`，即可对主程序与 NSIS 安装器完成签名。

### 3. 为购买或试用的客户签发专属离线授权文件（`.yqlic.json`）
客户安装并打开软件后，在首页/向导页复制其电脑唯一**设备序列号**（如 `YQSRV-8F3A-C219`）发给元企运营，运营使用离线签发工具生成绑定该机器的授权文件：

```bash
# 签发 40 席位正式商业授权（1 年服务期）
bun run tools:issue -- --serial YQSRV-8F3A-C219 --school "深圳南山科技实验小学" --venue "科创实验室 1" --seats 40 --teachers 3 --packs "PACK-BASE-1.0,PACK-SCN-PARK-1.0,PACK-BOT-MICRODUCK-1.0,PACK-BOT-FENGHUOLUN-1.0"

# 或签发 30 天限时评估试用授权
bun run tools:issue -- --serial YQSRV-8F3A-C219 --school "某试点学校" --seats 20 --teachers 1 --trial-days 30

# 查看历史签发审计台账
bun run tools:ledger
```

---

## 三、客户侧安装与部署方式（无需安装 Node.js / Git / 无需外网）

1. **教师主机**
   - 安装 `YQ Arena 教师端_2.0.0_x64-setup.exe`。从旧版覆盖升级时保留同一个机房数据目录及设备授权。
   - 首次打开自动在进程内拉起纯 Rust 校内服务器（监听 `0.0.0.0:8780` 与 UDP `41234`），默认注册开机自动启动。
   - 管理员按向导输入首次一次性初始化密码（界面支持本机一键读取，同时写入 `%APPDATA%\ai.yuanqee.arena.edu\server-data\FIRST_RUN_SETUP_PASSWORD.txt`，激活完成后自动销毁），设置管理员密码并导入 `.yqlic.json` 即刻激活。
   - 激活后，同局域网其他学生机既可直接用桌面浏览器访问 `http://<教师主机IP>:8780`（由内置 `AssetResolver` 直接提供静态前端），也可安装桌面客户端自动发现连接。

2. **学生机**
   ```bat
   "YQ Arena 学生端_2.0.0_x64-setup.exe" /S
   ```
   - 学生端自动发现教师主机，也支持填写地址。进入学生实训后按机位或班级码入座，由教师主机统一管理授权。
   - 两端可在同一台 Windows 电脑上安装和运行，学生端可使用 `http://127.0.0.1:8780` 连接。初次静默安装时可追加 `/NOAUTOSTART`。
