#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# n8n 云主机部署前一键环境体检脚本
# 检查项：CPU / 内存 / Swap / 磁盘可用空间 / Docker & Compose V2 / 核心端口占用
# ==============================================================================

PASS=0
WARN=0
FAIL=0

ok()   { echo "[PASS] $1"; PASS=$((PASS + 1)); }
warn() { echo "[WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "============================================================"
echo " n8n 云主机部署环境体检 (check-env.sh)"
echo "============================================================"

# 1. CPU 检查
CPU_CORES="$(nproc 2>/dev/null || echo 1)"
if [ "$CPU_CORES" -ge 2 ]; then
  ok "CPU 核心数: ${CPU_CORES} vCPU（满足 2 核推荐标准）"
else
  warn "CPU 核心数: ${CPU_CORES} vCPU（最低可跑，多工作流并发建议升级至 2 核）"
fi

# 2. 内存与 Swap 检查
MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
SWAP_MB="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"

if [ "$MEM_MB" -ge 3500 ]; then
  ok "物理内存: ${MEM_MB} MB（>= 4GB，非常适合 n8n + PostgreSQL 稳定运行）"
elif [ "$MEM_MB" -ge 1700 ]; then
  ok "物理内存: ${MEM_MB} MB（2GB 档，建议先验证个人轻量工作流）"
else
  fail "物理内存: ${MEM_MB} MB（低于 2GB，运行 n8n + PostgreSQL 极易 OOM，建议至少 2C2G）"
fi

if [ "$MEM_MB" -lt 3500 ] && [ "$SWAP_MB" -lt 1500 ]; then
  warn "Swap 空间仅 ${SWAP_MB} MB！2GB 内存主机强烈建议添加 2GB Swap 防 OOM："
  echo "       sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile"
  echo "       echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab"
else
  ok "Swap 空间: ${SWAP_MB} MB"
fi

# 3. 磁盘空间检查（根目录可用空间）
DISK_AVAIL_GB="$(df -BG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || echo 0)"
if [ "$DISK_AVAIL_GB" -ge 15 ]; then
  ok "根分区可用磁盘: ${DISK_AVAIL_GB} GB（满足 >= 15GB 建议）"
elif [ "$DISK_AVAIL_GB" -ge 8 ]; then
  warn "根分区可用磁盘: ${DISK_AVAIL_GB} GB（偏紧，务必保持 EXECUTIONS_DATA_PRUNE=true 定期清理日志）"
else
  fail "根分区可用磁盘仅 ${DISK_AVAIL_GB} GB（不足 8GB，拉镜像或写数据库可能爆盘）"
fi

# 4. Docker 与 Docker Compose V2 检查
if command -v docker >/dev/null 2>&1; then
  DOCKER_VER="$(docker --version 2>/dev/null || true)"
  ok "已安装 Docker: ${DOCKER_VER}"
else
  fail "未检测到 docker 命令！请先安装 Docker Engine（如使用官方脚本或云厂商镜像源）。"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  COMPOSE_VER="$(docker compose version 2>/dev/null || true)"
  ok "已安装 Docker Compose V2: ${COMPOSE_VER}"
else
  fail "未检测到 'docker compose'（V2 插件）！请安装 docker-compose-plugin。"
fi

# 5. 核心端口占用检查（80 / 443 / 5678）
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
    warn "端口 ${port}（${desc}）已被占用！如不使用该端口请忽略，否则请先排查占用进程（ss -tulnp | grep :${port}）或修改 .env 中端口。"
  else
    ok "端口 ${port}（${desc}）空闲可用"
  fi
}

check_port 5678 "n8n 默认访问端口"
check_port 80   "HTTP / Caddy 自动申请证书端口"
check_port 443  "HTTPS 反向代理端口"

# 6. 环境变量文件预检
if [ -f ".env" ]; then
  if grep -Eq "REPLACE_WITH_" .env; then
    warn "检测到当前目录 .env 仍包含 REPLACE_WITH_ 占位符，请替换后再执行 docker compose up -d"
  else
    ok "当前目录已存在 .env 且未发现未替换占位符"
  fi
else
  warn "尚未创建 .env 文件，请执行: cp .env.example .env 并修改密钥"
fi

echo "------------------------------------------------------------"
echo "体检完成：PASS=${PASS}  WARN=${WARN}  FAIL=${FAIL}"
if [ "$FAIL" -gt 0 ]; then
  echo "存在致命阻断项（FAIL），请按上方提示修复后再启动！"
  exit 1
fi
echo "环境满足基础部署条件，可按 README 执行 docker compose up -d。"
