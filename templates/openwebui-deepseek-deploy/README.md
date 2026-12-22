# Open WebUI 对接 DeepSeek API 一键部署模板（外部 API 模式）

把个人/小团队的 DeepSeek API（`deepseek-chat` / `deepseek-reasoner`）封装成私有 Web 聊天工作台，支持多账号分权与提示词管理，且**禁用本地 Ollama**——基于官方文档与常见部署估算，一台入门级 **2核2G 云主机（加 2G Swap）** 可用于试用，长期运行建议从 2核4G 开始验证。

> **本机实测**　Open WebUI 0.14.3（main 镜像）约 611 MiB。欢迎页、管理员初始化、模型列表与非流式聊天回包通过。使用本机模拟模型，未调用 DeepSeek，也未测试 slim 镜像。
>
> 2026-12-22 在 Windows Docker Desktop（WSL 2）上分套验证，使用独立卷和本机端口。内存为 docker stats 采样，未计宿主机和虚拟机开销，未测云主机、负载峰值或长期稳定性。

---

## 1. 硬件最低与推荐配置表（纯 API 模式 · 估算参考）

| 使用规模 | 入门参考 | 推荐配置 | 建议 Swap | 系统盘 | 资源参考说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 个人 / 家庭（1–3 人） | 2核 2G | 2核 4G | 2GB | 40GB SSD | 纯 API 模式不含本地模型推理，建议配合 `:slim` 精简镜像 |
| 小团队共享（5–20 人） | 2核 2G | 2核 4G | 2GB | 50GB SSD | 并发多用户对话与常规文档附件上传 |
| 团队含重度知识库（20+ 人） | 2核 4G | 4核 8G | 4GB | 80GB+ SSD | 如开启云端 Embedding RAG 与多模型中转 |

> **参考公开活动机型（核对日期 `2026-12-22`，实际以云厂商官方活动页实时展示为准）：**
> - **阿里云 ECS 经济型 e（2核2G / 3M 固定带宽 / 40G ESSD Entry / 不限流量）**：新老同享 **99 元/年**（官方规则确认活动截止日 `2027-03-31`，活动期内每年可同价续费 1 次、限保有 1 台、中途变配失权）；阿里云新客另有轻量 2C2G **68 元/年**（产品新客 79 元/年、每日 10:00/15:00 有 38 元限量秒杀）→ [前往阿里云查看实时底价](https://www.aliyun.com/minisite/goods?source=5176.29345612&userCode=ky295vvl)
> - **腾讯云 Lighthouse（官方特惠页 `lhsale`，活动有效期至 `2026-12-30`）**：CPS 专区入门低至 **68 元/年**，新客 `2核2G5M` 3年 **396 元**（日常价 1980 元）、`2核4G6M` 3年 **528 元**（日常价 2700 元），新老同享 `2核2G4M` 1年 **374.4 元** → [前往腾讯云查看实时底价](https://cloud.tencent.com/act/cps/redirect?redirect=2446&cps_key=a7ebbc6a194caa6bae458b6a9554aedc&from=console)
> - **推广披露**　上述链接含推广标识。通过链接购买后，维护者可能获得佣金。请以订单页实际价格为准。

---

## 2. 5 分钟部署命令

### 第一步：获取模板并体检主机环境
```bash
git clone https://github.com/mumu-github/ai-cloud-deploy-kit mumu-openwebui-deepseek-deploy && cd mumu-openwebui-deepseek-deploy/templates/openwebui-deepseek-deploy
chmod +x check-env.sh
./check-env.sh
```

### 第二步：填入 DeepSeek API Key 与随机密钥
```bash
umask 077
cp -n .env.example .env
# 生成随机 WEBUI_SECRET_KEY
openssl rand -hex 32
nano .env
```
务必替换：
- `DEEPSEEK_API_KEY`：在 DeepSeek 开放平台创建的 API Key
- `WEBUI_SECRET_KEY`：填入刚生成的 64 位随机串

### 第三步：一键启动
- **方式 A（SSH 隧道体验）**：
  ```bash
  docker compose up -d
  ```
  在自己的电脑运行 `ssh -N -L 3000:127.0.0.1:3000 用户名@服务器地址`，保持连接，打开 `http://localhost:3000` 完成管理员初始化。
  > 首次注册后在管理后台关闭注册，设置 `ENABLE_SIGNUP=false` 并执行 `docker compose up -d`。用新浏览器会话确认注册已关闭，再考虑对外提供 HTTPS。

- **方式 B（绑定域名 + 自动 HTTPS）**：
  在 `.env` 填入已解析的 `WEBUI_DOMAIN`，并将 `WEBUI_BIND_ADDR` 设为 `127.0.0.1`，放行 `80/443` 端口后运行：
  ```bash
  docker compose --profile https up -d
  ```

---

## 3. Top 5 高频报错与排坑指南

1. **改了 `.env` 里的 `DEEPSEEK_API_KEY` 或 `OPENAI_API_BASE_URL` 却没生效**
   - **原因**：Open WebUI 的接口连接配置在首次初始化后会持久化写入内部 SQLite（`webui.db`），后续重启默认优先读取数据库。
   - **解决**：直接在网页端 **管理员面板 -> 设置 -> 外部连接** 中修改并保存。

2. **国内云服务器启动容器后长时间白屏/转圈**
   - **原因**：默认完整镜像初始化时可能尝试连接外网拉取本地嵌入/语音模型。
   - **解决**：本模板已默认配置 `ENABLE_OLLAMA_API=false` 与 `HF_HUB_OFFLINE=1`；若希望镜像体积更轻，可将 `docker-compose.yml` 中的镜像标签改为官方 README 推荐的 `ghcr.io/open-webui/open-webui:slim`。

3. **2C2G 主机上传 PDF/Word 知识库时内存瞬间飙满、容器重启**
   - **原因**：容器内运行本地向量模型会瞬间消耗较高内存。
   - **解决**：宿主机开启 2GB Swap，并在 **管理员面板 -> 设置 -> 文档** 中把 Embedding 引擎切换为云端兼容 API。

4. **下拉菜单看不到 `deepseek-chat` 或 `deepseek-reasoner`**
   - **原因**：API Key 余额不足、填错地址，或模型列表未刷新。
   - **解决**：确认地址为 `https://api.deepseek.com`，并在 **管理员面板 -> 设置 -> 外部连接** 点击验证，或在 Model IDs 白名单手动添加 `deepseek-chat`、`deepseek-reasoner`。

5. **陌生人扫描公网 3000 端口恶意注册刷爆 API 额度**
   - **原因**：开放了公网 3000 端口且保持 `ENABLE_SIGNUP=true`。
   - **解决**：注册完管理员账号后立刻在后台关闭“允许新用户注册”，并保持 `DEFAULT_USER_ROLE=pending`（新用户须经管理员手动审批）。
