#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Dify 2C4G 轻量云主机一键安全开启 4GB Swap 脚本（幂等）
# 用法：sudo ./setup-swap.sh [Swap大小GB，默认4]
# ==============================================================================

SWAP_GB="${1:-4}"
SWAP_FILE="/swapfile_dify"

if [ "$(id -u)" -ne 0 ]; then
  echo "[ERROR] 请使用 root 或 sudo 运行本脚本：sudo ./setup-swap.sh ${SWAP_GB}"
  exit 1
fi

CURRENT_SWAP_MB="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
TARGET_MB=$((SWAP_GB * 1024))

if [ "$CURRENT_SWAP_MB" -ge "$((TARGET_MB - 256))" ]; then
  echo "[OK] 当前系统已有 ${CURRENT_SWAP_MB} MB Swap，无需重复创建。"
  free -h
  exit 0
fi

if [ -f "$SWAP_FILE" ]; then
  echo "[WARN] 检测到 ${SWAP_FILE} 已存在但未达到目标容量，请先检查 swapon --show 后再手动处理。"
  exit 1
fi

echo "[INFO] 正在创建 ${SWAP_GB}GB Swap 文件: ${SWAP_FILE} ..."
if command -v fallocate >/dev/null 2>&1; then
  fallocate -l "${SWAP_GB}G" "$SWAP_FILE"
else
  dd if=/dev/zero of="$SWAP_FILE" bs=1M count="$TARGET_MB" status=progress
fi

chmod 600 "$SWAP_FILE"
mkswap "$SWAP_FILE"
swapon "$SWAP_FILE"

if ! grep -q "$SWAP_FILE" /etc/fstab; then
  echo "${SWAP_FILE} none swap sw 0 0" >> /etc/fstab
fi

# 适度降低 swappiness，优先用物理内存，仅在峰值时平稳落盘防 OOM Kill
sysctl -w vm.swappiness=20 >/dev/null
if ! grep -q "^vm.swappiness=" /etc/sysctl.conf 2>/dev/null; then
  echo "vm.swappiness=20" >> /etc/sysctl.conf
fi

echo "[OK] Swap 创建并激活成功："
free -h
