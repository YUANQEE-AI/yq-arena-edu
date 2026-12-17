#!/usr/bin/env bash
# YQ Arena OS 具身智能教育实训平台 (v2.0.0)
# DEMO-KIT 便携演示盒自带 Wi-Fi 6 热点一键配置脚本（Ubuntu 24.04 + NetworkManager）
# 用途：在无学校内网的展会 / 校长室演示现场，自动拉起离线局域网热点，
#       iPad / 笔记本连入热点后直接访问 http://192.168.50.1 即可演示全部 48 课与 3D 仿真。

set -euo pipefail

SSID="${DEMO_WIFI_SSID:-YQ-Arena-Demo}"
PASSWORD="${DEMO_WIFI_PASS:-YqDemo2027}"
IFACE="${DEMO_WIFI_IFACE:-}"
GATEWAY_IP="${DEMO_WIFI_IP:-192.168.50.1/24}"
CON_NAME="yq-arena-demo-ap"

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 sudo 运行本脚本：sudo bash $0"
  exit 1
fi

if ! command -v nmcli >/dev/null 2>&1; then
  echo "未找到 nmcli（NetworkManager），请先执行：apt-get install -y network-manager"
  exit 1
fi

if [ -z "${IFACE}" ]; then
  IFACE=$(nmcli -t -f DEVICE,TYPE device status | awk -F: '$2=="wifi"{print $1; exit}')
fi

if [ -z "${IFACE}" ]; then
  echo "未检测到无线网卡设备，请确认迷你主机 Wi-Fi 模块已启用。"
  exit 1
fi

echo "正在无线网卡 [${IFACE}] 上配置离线演示热点..."
echo "  SSID:     ${SSID}"
echo "  密码:     ${PASSWORD}"
echo "  固定网关: ${GATEWAY_IP}"

nmcli connection delete "${CON_NAME}" >/dev/null 2>&1 || true

nmcli connection add \
  type wifi \
  ifname "${IFACE}" \
  con-name "${CON_NAME}" \
  autoconnect yes \
  ssid "${SSID}" \
  802-11-wireless.mode ap \
  802-11-wireless.band bg \
  wifi-sec.key-mgmt wpa-psk \
  wifi-sec.psk "${PASSWORD}" \
  ipv4.method shared \
  ipv4.addresses "${GATEWAY_IP}"

nmcli connection up "${CON_NAME}"

echo "======================================================================"
echo "  DEMO-KIT 便携演示热点已就绪！"
echo "  1) 演示电脑 / 平板连接 Wi-Fi：${SSID}（密码：${PASSWORD}）"
echo "  2) 浏览器打开：http://${GATEWAY_IP%%/*}:${HOST_PORT:-8780}"
echo "     （若启动容器时设置 HOST_PORT=80，可直接访问 http://${GATEWAY_IP%%/*}）"
echo "======================================================================"
