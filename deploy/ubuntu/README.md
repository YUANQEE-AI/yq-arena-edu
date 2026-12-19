# YQ Arena OS 具身智能教育实训平台（v2.0.0）— Ubuntu Server 24.04 LTS 一体机部署指南

本目录提供校内无外网预装一体机（**EDU-H1 / EDU-S1 / EDU-Y1 / DEMO-KIT**）的标准化 Docker Compose 部署编排、出厂自检与便携演示盒热点脚本。

## 1. 架构特点（V2.0 纯浏览器零安装）

- **单机纯内网闭环**：学生机、教师机、86 寸教室大屏均只需打开任意现代浏览器（Chrome / Edge / 奇安信安全浏览器）直连服务器内网地址，**零客户端安装、无惧机房还原卡重启、更新自动静默热生效**。
- **45 席整班并发**：原生支持 45 席整班同堂实训（可按授权扩展至 60 / 90 / 120 席），内置三层零 MAC 认座机制（固定内网 IP → 机房浏览器认座模式 → 4 位课堂码 + 45 格选座兜底）。
- **双盘数据隔离**：业务 SQLite（WAL 模式）挂载于高速 NVMe SSD（`/data/nvme`），每日自动加密备份滚动保留 30 天并写入独立备份盘（`/data/backup`）。
- **信创与国产化兼容**：后端容器基于标准 OCI 镜像，完整兼容 Ubuntu Server 24.04 LTS、openEuler 与麒麟 Kylin Linux。

## 2. 一体机标准部署步骤

### 2.1 准备双盘目录与 mDNS 域名

```bash
# 创建主数据盘与备份盘挂载目录
sudo mkdir -p /var/lib/yq-arena/nvme /var/lib/yq-arena/backup

# 可选：配置局域网免记 IP 域名 http://arena.local
sudo hostnamectl set-hostname arena
sudo apt-get update && sudo apt-get install -y avahi-daemon
sudo systemctl enable --now avahi-daemon
```

### 2.2 启动服务（Docker Compose）

```bash
# 方式 A：默认 8780 端口启动（访问 http://arena.local:8780）
docker compose up -d --build

# 方式 B：直接监听 80 端口（访问 http://arena.local，无需输入端口号）
HOST_PORT=80 docker compose up -d --build
```

首次启动（`YQ_MODE=production`）会在 `/var/lib/yq-arena/nvme/FIRST_RUN_SETUP_PASSWORD.txt` 生成一次性初始化密码。管理员在浏览器打开 `/#/wizard`，输入初始密码、配置学校场地并导入**硬件绑定加密离线授权文件**后即可正式投入教学。

### 2.3 出厂前自动自检

```bash
bash deploy/ubuntu/self-check.sh
```

脚本将依次核验：CPU 核心数、物理内存容量、双盘可用空间与物理隔离状态、Docker 容器健康度、`/api/v1/discovery` 接口响应与 mDNS 可达性。

## 3. DEMO-KIT 便携演示盒离线 Wi-Fi 6 热点配置

面向渠道代理商外出进校、展会无网络演示场景，可在预装 Ubuntu 的迷你主机上执行：

```bash
sudo HOST_PORT=80 bash deploy/ubuntu/setup-demo-hotspot.sh
```

完成后，教师笔记本或平板连入 `YQ-Arena-Demo` 热点并访问 `http://192.168.50.1` 即可体验全部 48 课、学生端 3 秒快切、一键载入满分程序及 45 席大屏展演模式（`/#/showcase`）。

## 4. 四大典型机房环境验收清单

| 环境类型 | 验证要点 |
| :--- | :--- |
| Windows 10/11 + 还原卡机房 | 固定内网 IP 自动认座；重启后浏览器打开网址自动找回座位；45 席同时 3D 运行流畅 |
| 统信 UOS / 麒麟 Kylin 信创机房 | 奇安信/Chromium 浏览器 WebGL 3D 视窗正常渲染；中文文本与积木块无乱码 |
| 无盘工作站 / 云桌面教室 | 纯浏览器零本地写入需求；服务端升级后刷新即完成前端静默热更新 |
| 86 寸希沃教学大屏（16:9） | 打开 `/#/showcase` 全屏展演模式，黑金深色主题与 45 席热力墙清晰可读，无视频流带宽压力 |
