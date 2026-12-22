#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Open WebUI + DeepSeek 云主机部署前一键环境体检脚本
# 检查项：CPU / 内存 / Swap / 磁盘可用空间 / Docker & Compose V2 / 核心端口占用
# ==============================================================================

PASS=0
WARN=0
FAIL=0

ok()   { echo "[PASS] $1"; PASS=$((PASS + 1)); }
warn() { echo "[WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "============================================================"
echo " Open WebUI (DeepSeek API 版) 部署环境体检 (check-env.sh)"
echo "============================================================"

# 1. CPU 检查
CPU_CORES="$(nproc 2>/dev/null || echo 1)"
if [ "$CPU_CORES" -ge 2 ]; then
  ok "CPU 核心数: ${CPU_CORES} vCPU（满足 2 核推荐标准）"
else
  warn "CPU 核心数: ${CPU_CORES} vCPU（单核纯 API 对话可跑，多人并发建议 2 核）"
fi

# 2. 内存与 Swap 检查
MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
SWAP_MB="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"

if [ "$MEM_MB" -ge 1700 ]; then
  ok "物理内存: ${MEM_MB} MB（可试用外部 API 模式，需按实际负载验证）"
elif [ "$MEM_MB" -ge 900 ]; then
  warn "物理内存: ${MEM_MB} MB（1GB 偏紧，务必配置 2GB Swap 并使用 :slim 镜像）"
else
  fail "物理内存仅 ${MEM_MB} MB（不足 1GB，无法稳定运行 Open WebUI，建议 2C2G 起步）"
fi

if [ "$MEM_MB" -lt 3500 ] && [ "$SWAP_MB" -lt 1500 ]; then
  warn "Swap 空间仅 ${SWAP_MB} MB！2GB 内存主机建议添加 2GB Swap 防止后台解析文档触发 OOM："
  echo "       sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile"
  echo "       echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab"
else
  ok "Swap 空间: ${SWAP_MB} MB"
fi

# 3. 磁盘空间检查
DISK_AVAIL_GB="$(df -BG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || echo 0)"
if [ "$DISK_AVAIL_GB" -ge 12 ]; then
  ok "根分区可用磁盘: ${DISK_AVAIL_GB} GB（满足镜像 + 对话数据需求）"
elif [ "$DISK_AVAIL_GB" -ge 6 ]; then
  warn "根分区可用磁盘: ${DISK_AVAIL_GB} GB（偏紧，Open WebUI 完整镜像约 2GB+，建议清理旧镜像）"
else
  fail "根分区可用磁盘仅 ${DISK_AVAIL_GB} GB（空间不足，拉取镜像可能失败）"
fi

# 4. Docker 与 Compose V2 检查
if command -v docker >/dev/null 2>&1; then
  ok "已安装 Docker: $(docker --version 2>/dev/null || true)"
else
  fail "未检测到 docker 命令！请先安装 Docker Engine。"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  ok "已安装 Docker Compose V2: $(docker compose version 2>/dev/null || true)"
else
  fail "未检测到 'docker compose'（V2 插件）！请安装 docker-compose-plugin。"
fi

# 5. 核心端口占用检查（3000 / 80 / 443）
check_port() {
  local port="$1"
  local desc="$2"
  local occupied=0
  if command -v ss >/dev/null 2>&1; then
    if ss -tuln 2>/dev/null | awk '{print $5}' | grep -Eq "(:|\\])${port}$"; then
      occupied=1
    fi
  elif command -v netstat >/dev/null 2>&1; then
    if netstat -tuln 2>/dev/null | awk '{print $4}' | grep -Eq "(:|\\])${port}$"; then
      occupied=1
    fi
  else
    warn "系统缺少 ss/netstat，跳过端口 ${port}（${desc}）检测"
    return
  fi

  if [ "$occupied" -eq 1 ]; then
    warn "端口 ${port}（${desc}）已被占用！请检查已有进程或在 .env 中修改 WEBUI_PORT。"
  else
    ok "端口 ${port}（${desc}）空闲可用"
  fi
}

check_port 3000 "Open WebUI 默认访问端口"
check_port 80   "HTTP / Caddy 自动证书端口"
check_port 443  "HTTPS 反向代理端口"

# 6. 环境变量文件预检
if [ -f ".env" ]; then
  if grep -Eq "REPLACE_WITH_" .env; then
    warn "检测到 .env 中仍含 REPLACE_WITH_ 占位符，请先填入真实 DEEPSEEK_API_KEY 与 WEBUI_SECRET_KEY"
  else
    ok "当前目录已配置 .env 且无未替换占位符"
  fi
else
  warn "尚未创建 .env 文件，请先执行: cp .env.example .env"
fi

echo "------------------------------------------------------------"
echo "体检完成：PASS=${PASS}  WARN=${WARN}  FAIL=${FAIL}"
if [ "$FAIL" -gt 0 ]; then
  echo "存在致命阻断项（FAIL），请修复后再启动！"
  exit 1
fi
echo "环境检查通过，可继续执行 docker compose up -d。"
