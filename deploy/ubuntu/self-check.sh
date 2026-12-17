#!/usr/bin/env bash
# YQ Arena OS 具身智能教育实训平台 (v2.0.0)
# 校内预装一体机出厂前自动自检脚本（Ubuntu Server 24.04 LTS / openEuler / Kylin）

set -euo pipefail

PORT="${HOST_PORT:-8780}"
NVME_DIR="${YQ_HOST_NVME_DIR:-/var/lib/yq-arena/nvme}"
BACKUP_DIR="${YQ_HOST_BACKUP_DIR:-/var/lib/yq-arena/backup}"
PASS=0
WARN=0
FAIL=0

ok()   { echo "  [PASS] $1"; PASS=$((PASS + 1)); }
warn() { echo "  [WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "  [FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "======================================================================"
echo "  YQ Arena OS 具身智能教育实训平台 · 一体机出厂自检 (v2.0.0)"
echo "======================================================================"

# 1. 操作系统与内核
OS_NAME=$(grep '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"' || uname -s)
echo "系统环境: ${OS_NAME} ($(uname -m), Kernel $(uname -r))"

# 2. CPU 核心数检测（标配 >= 8 核）
CPU_CORES=$(nproc 2>/dev/null || echo 0)
if [ "${CPU_CORES}" -ge 8 ]; then
  ok "CPU 线程数 ${CPU_CORES} 核（满足 45 席整班并发标配 >= 8 核）"
elif [ "${CPU_CORES}" -ge 4 ]; then
  warn "CPU 线程数 ${CPU_CORES} 核（低于标配 8 核，适用于 DEMO-KIT 便携演示盒）"
else
  fail "CPU 线程数 ${CPU_CORES} 核不足（最低要求 4 核，45 席标配 8 核）"
fi

# 3. 内存检测（45 席标配 >= 16GB，推荐 32GB）
MEM_GB=$(awk '/MemTotal/ {printf "%.0f", $2/1024/1024}' /proc/meminfo 2>/dev/null || echo 0)
if [ "${MEM_GB}" -ge 30 ]; then
  ok "物理内存 ${MEM_GB} GB（满足 32GB 推荐规格）"
elif [ "${MEM_GB}" -ge 15 ]; then
  ok "物理内存 ${MEM_GB} GB（满足 16GB 最低标配规格）"
else
  fail "物理内存 ${MEM_GB} GB 偏低（建议 >= 16GB）"
fi

# 4. 磁盘空间与双盘隔离检查
if [ -d "${NVME_DIR}" ]; then
  NVME_AVAIL_GB=$(df -BG "${NVME_DIR}" | awk 'NR==2 {gsub("G","",$4); print $4}')
  if [ "${NVME_AVAIL_GB}" -ge 50 ]; then
    ok "主数据目录 ${NVME_DIR} 可用空间 ${NVME_AVAIL_GB} GB"
  else
    warn "主数据目录 ${NVME_DIR} 可用空间 ${NVME_AVAIL_GB} GB（建议 >= 50 GB）"
  fi
else
  warn "主数据目录 ${NVME_DIR} 尚未创建（首次启动 Docker Compose 将自动初始化）"
fi

if [ -d "${BACKUP_DIR}" ]; then
  BAK_AVAIL_GB=$(df -BG "${BACKUP_DIR}" | awk 'NR==2 {gsub("G","",$4); print $4}')
  NVME_DEV=$(df "${NVME_DIR}" 2>/dev/null | awk 'NR==2 {print $1}' || true)
  BAK_DEV=$(df "${BACKUP_DIR}" 2>/dev/null | awk 'NR==2 {print $1}' || true)
  if [ -n "${NVME_DEV}" ] && [ "${NVME_DEV}" != "${BAK_DEV}" ]; then
    ok "独立双盘备份目录 ${BACKUP_DIR} 已隔离挂载（设备 ${BAK_DEV}，可用 ${BAK_AVAIL_GB} GB）"
  else
    warn "备份目录 ${BACKUP_DIR} 与主数据盘同设备（可用 ${BAK_AVAIL_GB} GB）；正式出厂建议挂载独立第二块硬盘"
  fi
else
  warn "备份目录 ${BACKUP_DIR} 尚未创建"
fi

# 5. Docker 运行状态检查
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    ok "Docker 引擎运行正常 ($(docker --version | cut -d',' -f1))"
    CONTAINER_HEALTH=$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' yq-arena-os-edu 2>/dev/null || echo "missing")
    if [ "${CONTAINER_HEALTH}" = "healthy" ] || [ "${CONTAINER_HEALTH}" = "running" ]; then
      ok "核心容器 yq-arena-os-edu 状态: ${CONTAINER_HEALTH}"
    else
      warn "容器 yq-arena-os-edu 当前状态: ${CONTAINER_HEALTH}（请先运行 docker compose up -d）"
    fi
  else
    fail "Docker 服务未启动或当前用户无权限访问 Docker daemon"
  fi
else
  fail "未安装 Docker（请安装 Docker Engine 与 docker-compose-plugin）"
fi

# 6. HTTP API 服务发现与 45 席容量校验
DISCOVERY_JSON=$(curl -fsS --max-time 5 "http://127.0.0.1:${PORT}/api/v1/discovery" 2>/dev/null || true)
if [ -n "${DISCOVERY_JSON}" ]; then
  ok "本地服务接口 http://127.0.0.1:${PORT}/api/v1/discovery 响应正常 (HTTP 200)"
  if echo "${DISCOVERY_JSON}" | grep -q '"service":"yq-arena-os-edu"'; then
    ok "服务标识校验通过 (yq-arena-os-edu)"
  else
    fail "服务响应内容异常"
  fi
else
  fail "无法连接 http://127.0.0.1:${PORT}/api/v1/discovery（服务未启动或端口不一致）"
fi

# 7. mDNS (arena.local) 检查
if systemctl is-active --quiet avahi-daemon 2>/dev/null; then
  ok "Avahi mDNS 守护进程运行中（局域网支持 http://$(hostname).local:${PORT} 访问）"
else
  warn "未启用 avahi-daemon（如需教室通过 http://arena.local 直连，请安装 avahi-daemon 并将主机名设为 arena）"
fi

echo "----------------------------------------------------------------------"
echo "  自检汇总: PASS=${PASS}  WARN=${WARN}  FAIL=${FAIL}"
echo "======================================================================"

if [ "${FAIL}" -gt 0 ]; then
  exit 1
fi
