#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Dify 1.x 云主机部署前一键环境体检脚本
# 检查项：CPU / 内存底线(>=4G) / Swap / 磁盘可用空间 / Docker & Compose(>=2.35) / 端口
# ==============================================================================

PASS=0
WARN=0
FAIL=0

ok()   { echo "[PASS] $1"; PASS=$((PASS + 1)); }
warn() { echo "[WARN] $1"; WARN=$((WARN + 1)); }
fail() { echo "[FAIL] $1"; FAIL=$((FAIL + 1)); }

echo "============================================================"
echo " Dify 1.x 云主机部署环境体检 (check-env.sh)"
echo "============================================================"

# 1. CPU 检查
CPU_CORES="$(nproc 2>/dev/null || echo 1)"
if [ "$CPU_CORES" -ge 4 ]; then
  ok "CPU 核心数: ${CPU_CORES} vCPU（达到 4 核生产推荐档）"
elif [ "$CPU_CORES" -ge 2 ]; then
  ok "CPU 核心数: ${CPU_CORES} vCPU（达到官方 2 核最低门槛，高并发建议 4 核）"
else
  fail "CPU 核心数仅 ${CPU_CORES} vCPU（低于 Dify 官方 2 核底线，强烈建议至少 2C4G/4C8G）"
fi

# 2. 物理内存与 Swap 检查
MEM_MB="$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"
SWAP_MB="$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)"

if [ "$MEM_MB" -ge 7200 ]; then
  ok "物理内存: ${MEM_MB} MB（>= 8GB，非常适合 Dify 1.x 完整栈与 RAG 知识库）"
elif [ "$MEM_MB" -ge 3500 ]; then
  warn "物理内存: ${MEM_MB} MB（4GB 档，满足官方最低门槛；可按需运行 sudo ./setup-swap.sh 开 4G Swap 并启用本目录内存护栏）"
else
  fail "物理内存仅 ${MEM_MB} MB（低于 4GB！Dify 1.x 含 Weaviate/Worker/Plugin Daemon 存在内存不足风险，切勿在 2G 机器强跑）"
fi

if [ "$MEM_MB" -lt 7200 ] && [ "$SWAP_MB" -lt 3500 ]; then
  warn "Swap 空间仅 ${SWAP_MB} MB！4GB 内存跑 Dify 1.x 强烈建议先运行：sudo ./setup-swap.sh（创建 4GB Swap）"
else
  ok "Swap 空间: ${SWAP_MB} MB"
fi

# 3. 磁盘空间检查
DISK_AVAIL_GB="$(df -BG / 2>/dev/null | awk 'NR==2 {gsub("G","",$4); print $4}' || echo 0)"
if [ "$DISK_AVAIL_GB" -ge 25 ]; then
  ok "根分区可用磁盘: ${DISK_AVAIL_GB} GB（满足 Dify 多镜像 + 向量库与日志空间）"
elif [ "$DISK_AVAIL_GB" -ge 15 ]; then
  warn "根分区可用磁盘: ${DISK_AVAIL_GB} GB（仅够拉镜像体验，上传知识库后易爆盘，建议 >= 40GB 系统盘）"
else
  fail "根分区可用磁盘仅 ${DISK_AVAIL_GB} GB（Dify 1.x 全套镜像与卷很容易撑爆小盘，请先扩容或清理）"
fi

# 4. Docker 与 Docker Compose 版本检查（官方 2026 建议 Compose >= 2.35.0）
if command -v docker >/dev/null 2>&1; then
  ok "已安装 Docker: $(docker --version 2>/dev/null || true)"
else
  fail "未检测到 docker 命令！请先安装 Docker Engine。"
fi

if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  RAW_VER="$(docker compose version --short 2>/dev/null || true)"
  CLEAN_VER="${RAW_VER#v}"
  MAJOR="$(echo "$CLEAN_VER" | cut -d. -f1)"
  MINOR="$(echo "$CLEAN_VER" | cut -d. -f2)"
  if [ "${MAJOR:-0}" -gt 2 ] || { [ "${MAJOR:-0}" -eq 2 ] && [ "${MINOR:-0}" -ge 35 ]; }; then
    ok "Docker Compose 版本: ${RAW_VER}（满足 Dify 官方 >= v2.35.0 建议）"
  else
    fail "Docker Compose 版本为 ${RAW_VER}，低于官方建议的 v2.35.0，建议升级 docker-compose-plugin 以防解析报错。"
  fi
else
  fail "未检测到 'docker compose'（V2 插件）！请安装最新 docker-compose-plugin。"
fi

# 5. 核心端口占用检查（80 / 443 / 5003）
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
    warn "端口 ${port}（${desc}）已被占用！可在 dify/docker/.env 中修改 对应的 EXPOSE_NGINX_PORT、EXPOSE_NGINX_SSL_PORT 或 EXPOSE_PLUGIN_DEBUGGING_PORT。"
  else
    ok "端口 ${port}（${desc}）空闲可用"
  fi
}

check_port 80   "Dify Nginx HTTP 默认入口"
check_port 443  "Dify Nginx HTTPS 默认入口"
check_port 5003 "Dify 插件调试端口（仅限本机）"

echo "------------------------------------------------------------"
echo "体检完成：PASS=${PASS}  WARN=${WARN}  FAIL=${FAIL}"
if [ "$FAIL" -gt 0 ]; then
  echo "存在致命阻断项（FAIL），请按上方提示修复或升级主机规格后再部署 Dify！"
  exit 1
fi
echo "主机满足 Dify 1.x 基础运行条件，可继续拉取官方仓库并叠加本目录 docker-compose.yml 启动。"
