# 机房部署与镜像静默安装说明（NF-05 / CL-11 / SV-01）

## 一、校内预装服务器部署步骤（≤ 10 分钟）

1. 将预装服务器接入机房千兆交换机（无需连接外网），接通电源。
2. 建议在机房路由器/交换机上为服务器绑定固定局域网 IP（例如 `192.168.1.100`），开放局域网端口：
   - `TCP 8780`：HTTP API、WebSocket 实时推送与静态客户端托管
   - `UDP 41234`：局域网自动服务发现（`SV-03`）
3. 在教师机打开客户端，若为出厂新机（`FRESH_INSTALL=1`），使用随箱一次性初始密码完成**首次设置向导**（`SV-02`）：
   - 修改管理员密码
   - 填写学校名称、教学场地与固定局域网地址
   - 导入元企按服务器序列号签发的 `.yqlic.json` 离线授权文件
   - 在「备份与恢复」页面**导出 AES-256 主密钥备份**至离线 U 盘妥善保管（换机恢复必备）

## 二、Windows 学生机静默安装与还原卡适配

教师机安装 `YQ Arena 教师端_2.0.0_x64-setup.exe`，学生机镜像使用学生端安装包。两端可以同机安装，教师端保留 `%APPDATA%\ai.yuanqee.arena.edu` 中的已有机房数据和授权。学生端使用独立的 `%APPDATA%\ai.yuanqee.arena.edu.student`。

```bat
:: 全新安装时默认开启学生端开机自启动（HKCU\...\Run\YQArenaOSEduStudent）
"YQ Arena 学生端_2.0.0_x64-setup.exe" /S

:: 如不需要开机自动启动，可追加 /NOAUTOSTART 参数
"YQ Arena 学生端_2.0.0_x64-setup.exe" /S /NOAUTOSTART
```
学生端启动时自动发现教师主机。也可以填写教师端状态栏显示的局域网地址，再进入学生实训。机房快捷方式可附加 `--server-url=http://192.168.1.100:8780`。

### 还原保护分区外置缓存配置（`CL-11` / `NF-04`）
若机房 C 盘装有冰点还原、联想同传或电子教室还原卡，建议将客户端离线缓存目录指向**不受还原保护的数据盘**（如 `D:\YQArenaCache`），以保存新开通课程包资源与断网暂存作品（缓存内**绝不含学生姓名或学号**）：

- **方式 A（桌面快捷方式参数）**：
  ```bat
  "%LOCALAPPDATA%\YQ Arena 学生端\yq-arena-student.exe" --cache-dir=D:\YQArenaCache
  ```
- **方式 B（系统环境变量）**：
  设置 `YQ_CACHE_DIR=D:\YQArenaCache`。学生端的数据保存在该目录的 `student` 子目录。
- **方式 C（全盘还原机房）**：
  无需额外配置，学生机每次开机后自动通过 `GET /api/v1/resources/manifest` 从校内服务器补齐新增课程包，且座位号按网卡 MAC 地址存于校内服务器，重启不丢失（`SV-04`）。

## 三、客户端运行权限要求
- `requestedExecutionLevel: asInvoker` — 日常学生上课**不需要** Windows 管理员权限。
- 最低硬件要求：Windows 10/11 64 位、Intel Core i5 第 8 代（4 核）、8 GB RAM、Intel UHD 620 集成显卡、20 GB 可用空间、1920×1080（兼容 1366×768）。

## 四、客户端桌面安装包构建（Tauri 2 + 纯 Rust 服务端）

```bash
cd yq-arena-os-edu
bun run desktop:install   # 首次安装 @tauri-apps/cli
bun run release:win       # 在 apps/desktop-tauri/dist-installers 生成两份 NSIS 安装包和校验清单
```
