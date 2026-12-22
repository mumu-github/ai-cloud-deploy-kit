# Dify 1.21.0 国内云主机自部署最小避坑指南与内存护栏模板

Dify 1.x（本模板已针对上游 **`langgenius/dify` `1.21.0`** 核验合并配置）引入了独立的 `plugin_daemon`、`sandbox`、`weaviate`、`db_postgres` 等微服务组件，默认拉起十余个常驻容器。直接照搬默认配置部署在低配云主机上，常见问题包括拉镜像超时、Weaviate/Worker 触发 OOM（Exit Code 137）及日志写满小系统盘。

本模板采用工程覆盖方式：**锁定兼容的上游官方 `1.21.0` 仓库 + 叠加本目录内存护栏 `docker-compose.yml` + 一键体检与 Swap 脚本**。

> **本机实测**　Dify 1.21.0 使用 1 个 Celery 并发槽，15 个常驻容器合计约 2.85 GiB，另有 1 个初始化容器正常退出。安装页、API、Celery、WebSocket 握手和 Python 沙箱均通过，6 × 7 返回 42。未进行知识库导入或大模型推理。
>
> 2026-12-22 在 Windows Docker Desktop（WSL 2）上分套验证，使用独立卷和本机端口。内存为 docker stats 采样，未计宿主机和虚拟机开销，未测云主机、负载峰值或长期稳定性。

此前实测日志出现 Dify 社区心跳和 Weaviate 遥测。当前覆盖文件禁用这两项及 Next.js 遥测，未逐一审计所有出站连接。

插件调试端口 `EXPOSE_PLUGIN_DEBUGGING_PORT` 只填数字（默认 5003），绑定地址由覆盖文件设置。所有启动、更新和重建操作都要带上两个 Compose 文件，否则会丢失本机绑定和资源限制。

---

## 1. Dify 1.x 硬件门槛参考表（基于官方文档与常规部署经验估算）

| 场景 | 入门参考 | 推荐配置 | 建议 Swap | 系统盘 | 说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 个人体验 / 少量测试（1–3 人） | **2核 4G**（官方最低底线） | **4核 8G** | 4GB（建议） | 50GB+ SSD | 2C4G 建议预留 4G Swap 并启用本目录内存限额，避免并发传大 PDF |
| 小团队 / 含 RAG 知识库（5–20 人） | 4核 8G | **4核 8G** | 4GB | 80GB+ SSD | Weaviate 索引与 Worker 文档切片内存更充裕 |
| 生产业务 / 多知识库（20+ 人） | 4核 8G | **8核 16G** | 4GB | 100GB+ SSD | 建议固定带宽机型并将数据库/对象存储按需外置 |

> **⚠️ 硬件红线**：Dify 官方 README 明确最低要求 **2 CPU cores + 4 GiB RAM + Docker Compose v2.35.0+**，**切勿使用 2核2G 云主机硬跑 Dify 1.x**。
>
> **参考公开活动机型（核对日期 `2026-12-22`，实际以云厂商官方活动页实时展示为准）：**
> - **腾讯云（轻量官方特惠页 `lhsale`，活动有效期至 `2026-12-30`）**：新客 `4核8G10M` 1年 **630 元**（日常价 2520 元；买1年送3个月为 1008 元）、3年 **2268 元**（日常价 7560 元；企业专享 `4核8G12M` 1年 690 元 / 3年 2488 元）；预算有限仅做个人体验可看产品首单 `4核4G3M` **109 元/年**（日常价 780 元，不支持调配）或 `2核4G6M` 3年 **528 元** → [前往腾讯云查看实时底价](https://cloud.tencent.com/act/cps/redirect?redirect=2446&cps_key=a7ebbc6a194caa6bae458b6a9554aedc&from=console)
> - **阿里云**：4核8G 与 2核4G（含 ECS u2i / u1 / 轻量 2C4G）在 2026-12-22 未登录态官方活动页显示「询价中 / 点击立即购买获取最新价格」，具体实时报价与续费政策请直接点击查看 → [前往阿里云查看实时底价](https://www.aliyun.com/minisite/goods?source=5176.29345612&userCode=ky295vvl)
> - **推广披露**　上述链接含推广标识。通过链接购买后，维护者可能获得佣金。请以订单页实际价格为准。

---

## 2. 部署步骤

### 第一步：先做主机体检（含 Docker Compose >= v2.35.0 检查）
```bash
chmod +x check-env.sh setup-swap.sh
./check-env.sh
```
如脚本提示物理内存为 4GB 且 Swap 不足，按需执行以下脚本。它会写入 /etc/fstab 并调整 swappiness：
```bash
sudo ./setup-swap.sh 4
```

### 第二步：国内 Docker 镜像加速配置（可选，缓解拉取超时）
编辑 `/etc/docker/daemon.json`（填入你的合规镜像加速地址），并限制全局容器日志体积：
```json
{
  "registry-mirrors": [
    "https://<你的阿里云ACR专属加速前缀>.mirror.aliyuncs.com"
  ],
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "20m",
    "max-file": "3"
  }
}
```
重启 Docker：
```bash
sudo systemctl daemon-reload && sudo systemctl restart docker
```

### 第三步　从模板目录启动 Dify 1.21.0

下面的命令只用于全新安装。在同一个终端里从 `templates/dify-cn-quick-deploy` 开始，使用模板自带的环境变量示例。已有实例请保留原配置和密钥，逐项核对差异。

```bash
(
set -e
umask 077
kit="$PWD"
git clone --branch 1.21.0 --depth 1 https://github.com/langgenius/dify.git dify
cd dify/docker
test ! -e .env
cp "$kit/.env.example" .env
# 将下方生成的随机值填入 DIFY_AGENT_LOCAL_SANDBOX_AUTH_TOKEN
openssl rand -hex 32
nano .env
! grep -q REPLACE_WITH_ .env || exit 1
docker compose -f docker-compose.yaml -f "$kit/docker-compose.yml" up -d
docker compose -f docker-compose.yaml -f "$kit/docker-compose.yml" ps
)
```

在自己的电脑运行 `ssh -N -L 8080:127.0.0.1:80 用户名@服务器地址`，保持连接，打开 `http://localhost:8080/install` 完成管理员初始化。需要对外服务时，先配置宿主机 HTTPS 反向代理。插件调试端口保持本机访问。

默认 `CELERY_WORKER_AMOUNT=1` 适合低并发体验。用 `docker stats --no-stream` 检查用量，再按实际排队和可用内存调整。覆盖文件只给部分容器设置内存上限，4 GiB 主机仍有内存不足风险。停止超时也可能出现退出码 137，请结合 `State.OOMKilled` 和系统日志判断。


---

## 3. Top 5 高频报错与排坑参考

1. **容器频繁自动重启，`docker inspect` 显示 `OOMKilled: true`（Exit Code 137）**
   - **原因**：`weaviate` 向量库在 RAG 索引时或 `worker` 切片大文档时瞬时吃光 4GB 内存。
   - **解决**：检查 Swap 和并发设置并叠加本目录 `docker-compose.yml` 内存限制；若仍频繁重启，需升级至 4核8G。

2. **执行 `docker compose up -d` 报配置解析错误**
   - **原因**：Docker Compose 版本低于官方要求的 **v2.35.0**，或拉取了与覆盖文件服务名不匹配的版本。
   - **解决**：升级 `docker-compose-plugin` 至 v2.35.0+，并按本 README 拉取 `--branch 1.21.0`。

3. **80 / 443 端口冲突，Nginx 容器起不来**
   - **原因**：宿主机已装宝塔面板、原生 Nginx 或 Caddy 占用了 80 端口。
   - **解决**：在 `dify/docker/.env` 中增加 `EXPOSE_NGINX_PORT=8080` 与 `EXPOSE_NGINX_SSL_PORT=8443`，再由宿主机反代转发。

4. **Agent / 沙箱节点鉴权报错**
   - **原因**：未按 `1.21.0` 要求在 `.env` 中设置 `DIFY_AGENT_LOCAL_SANDBOX_AUTH_TOKEN`。
   - **解决**：使用 `openssl rand -hex 32` 生成非空随机串填入后重新执行 `docker compose ... up -d`。

5. **批量零散上传大量小文件后，Weaviate 内存居高不下**
   - **原因**：过多分散知识库/文件易引起 HNSW 索引与 Go GC 抖动。
   - **解决**：尽量合并同主题文档后再批量导入，并持续关注官方版本更新。
