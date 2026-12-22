# n8n 中文轻量云主机一键 Docker 部署模板

专为国内阿里云 / 腾讯云轻量主机与 ECS 优化的 **n8n（官方生产标签 `:stable`）+ PostgreSQL 17** 最小部署骨架，包含：
- 中国时区双配（`TZ` + `GENERIC_TIMEZONE`，避免定时触发器偏 8 小时）
- 轻量机防 OOM 内存约束（`NODE_OPTIONS` + 容器 `memory` 上限）
- 执行历史定期清理开关（防止小系统盘被日志撑满）
- 内置可选 Caddy 自动 HTTPS 反向代理（一条命令支持域名 + Webhook 回调）
- 上机前一键体检脚本 `check-env.sh`

> **本机实测**　n8n 3.7.4 搭配 PostgreSQL 17.12，新卷初始化和就绪检查通过。手动工作流计算 17 + 25 得到 42，数据库记录 success。工作流结束后两次容器合计约 788、693 MiB。此前搭配 PostgreSQL 16 的一次读数约 536 MiB，采样时点不同，不能据此比较版本性能。
>
> 2026-12-22 在 Windows Docker Desktop（WSL 2）上分套验证，使用独立卷和本机端口。内存为 docker stats 采样，未计宿主机和虚拟机开销，未测云主机、负载峰值或长期稳定性。

新装复制示例后使用 PostgreSQL 17。已有 16 数据卷请保留原 .env 和加密密钥，缺少 POSTGRES_MAJOR 时回退到 16。跨大版本须先备份并验证恢复，再按 [PostgreSQL 升级指南](https://www.postgresql.org/docs/17/upgrading.html) 迁移到新卷。

镜像缺少 Python 3，内置任务运行器也有弃用提示。Python 节点需另配外部运行器，本次只测了基础工作流。

---

## 1. 硬件最低与推荐配置表（基于官方文档与常见部署经验参考）

| 场景 | 入门参考 | 推荐配置 | 建议 Swap | 系统盘 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 个人自动化（1–3 人 / <15 条工作流） | 2核 2G | 2核 2G（开 Swap）或 2核 4G | 2GB | 40GB SSD | 搭配 PG17 与大 JSON/二进制处理建议开 2G Swap 防尖峰 |
| 小团队 / AI Agent 工作流（5–20 人） | 2核 4G | 2核 4G / 4核 4G | 2GB~4GB | 50GB+ SSD | 减少复杂工作流并发触发 OOM（Exit Code 137）风险 |
| 高并发生产（20+ 人） | 4核 8G | 4核 8G+ | 4GB | 80GB+ SSD | 建议优先考虑固定带宽机型，减少高峰回调抖动 |

> **参考公开活动机型（核对日期 `2026-12-22`，实际以云厂商官方活动页实时展示为准）：**
> - **阿里云 ECS 经济型 e（2核2G / 3M 固定带宽 / 40G ESSD Entry / 不限流量）**：新老同享 **99 元/年**（官方规则确认活动截止日为 **`2027-03-31`**，活动期内每年可同价续费 1 次、同实名限 1 台、中途变配失权）→ [前往阿里云查看实时底价](https://www.aliyun.com/minisite/goods?source=5176.29345612&userCode=ky295vvl)
> - **腾讯云 Lighthouse（官方特惠页 `lhsale`，活动有效期至 `2026-12-30`）**：产品新客 `4核4G3M` 首年 **109 元**（日常价 780 元，不支持调配）、个人新客 `2核4G5M` 首年 **188 元**（买1年送3个月为 312 元）或 `2核4G6M` 3年 **528 元**（日常价 2700 元，到期按刊例价或续费专区 5.5 折起）→ [前往腾讯云查看实时底价](https://cloud.tencent.com/act/cps/redirect?redirect=2446&cps_key=a7ebbc6a194caa6bae458b6a9554aedc&from=console)
> - **推广披露**　上述链接含推广标识。通过链接购买后，维护者可能获得佣金。请以订单页实际价格为准。

---

## 2. 新装部署步骤

### 第一步：获取模板并执行环境体检
```bash
git clone https://github.com/mumu-github/ai-cloud-deploy-kit mumu-n8n-cn-quick-deploy && cd mumu-n8n-cn-quick-deploy/templates/n8n-cn-quick-deploy
chmod +x check-env.sh
./check-env.sh
```

### 第二步：准备 `.env` 环境变量（严禁沿用默认占位符）
```bash
umask 077
cp -n .env.example .env
# 生成 64 位随机加密密钥（务必离线抄录备份！）
openssl rand -hex 32
nano .env
```
新装时填写以下配置：
- `POSTGRES_PASSWORD`：自定义高强度数据库密码
- `N8N_ENCRYPTION_KEY`：粘贴刚生成的 64 位随机十六进制串
- `N8N_HOST` / `WEBHOOK_URL`：本机测试保留默认值，HTTPS 模式改为域名和对应的完整 URL

### 第三步：启动容器
- **方式 A（本机或 SSH 隧道测试）**：
  ```bash
  docker compose up -d
  ```
  在自己的电脑运行 `ssh -N -L 5678:127.0.0.1:5678 用户名@服务器地址`，保持连接，打开 `http://localhost:5678` 完成管理员初始化。

- **方式 B（绑定域名 + 自动 HTTPS 证书，推荐接飞书/企微/GitHub Webhook）**：
  先将域名 A 记录解析到服务器 IP，在云防火墙放行 `80` 和 `443`，在 `.env` 中设置 `N8N_HOST=你的域名`、`N8N_BIND_ADDR=127.0.0.1`、`N8N_PROTOCOL=https`、`WEBHOOK_URL=https://你的域名`、`N8N_SECURE_COOKIE=true`，然后执行：
  ```bash
  docker compose --profile https up -d
  ```

### 第四步：查看状态与日志
```bash
docker compose ps
docker compose logs -f --tail 50 n8n
```

---

## 3. Top 5 高频报错与排坑参考

1. **打开网页提示 `Your n8n server is configured to use a secure cookie`**
   - **原因**：使用纯 `http://IP:5678` 访问，但 `.env` 里设了 `N8N_SECURE_COOKIE=true`。
   - **解决**：仅在本机或 SSH 隧道测试时将 `.env` 中 `N8N_SECURE_COOKIE` 改为 `false` 后执行 `docker compose up -d`；正式环境建议改用 `--profile https` 上 HTTPS。

2. **定时触发器（Schedule Trigger）总比北京时间慢 8 小时**
   - **原因**：未同时配置 `TZ=Asia/Shanghai` 与 `GENERIC_TIMEZONE=Asia/Shanghai`。
   - **解决**：本模板已双配上述变量，同时建议在 n8n 工作流 Settings 中核对时区。

3. **跑大文件/长 JSON 循环时容器突然退出（`Exit Code 137`）**
   - **原因**：先查 docker inspect 的 State.OOMKilled 和系统日志。退出码 137 也可能来自停止超时后的强制结束。
   - **解决**：按 `check-env.sh` 提示为宿主机开启 2GB Swap，并在 `.env` 中保持 `N8N_NODE_MAX_OLD_SPACE_MB=1024`。

4. **升级或重装后所有已配置 API 凭证报解密失败**
   - **原因**：未固定 `N8N_ENCRYPTION_KEY`，或重装丢掉了旧密钥。
   - **解决**：务必在首次启动前固定 `.env` 中的 `N8N_ENCRYPTION_KEY` 并异地备份。

5. **国内拉取 `docker.n8n.io/n8nio/n8n:stable` 超时**
   - **原因**：部分国内机房访问海外镜像仓链路不稳定。
   - **解决**：在宿主机 `/etc/docker/daemon.json` 配置合规镜像加速或自建镜像中转后重启 Docker 再拉取。
