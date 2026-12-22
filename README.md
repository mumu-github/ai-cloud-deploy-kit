# 开源 AI 云主机配型计算器 & 一键 Docker 部署模板合集

面向国内阿里云 / 腾讯云个人与小团队用户的 **Dify 1.21.0 · n8n · Open WebUI (DeepSeek API) · ComfyUI** 硬件配型算账工具与防 OOM 部署模板骨架。

[在线配型计算器](https://mumu-github.github.io/ai-cloud-deploy-kit/site/) · [离线使用说明](#离线使用)

## 离线使用

下载并解压仓库，打开 `site/index.html`。先选择项目、人数和购买周期，再核对推荐机型的限制。安装命令请在仓库根目录执行。先阅读对应模板的 README，已有部署请保留原数据卷、密钥和配置。

## 包含内容

1. **纯静态零依赖配型与底价计算器（`site/`）**
   - 直接托管 GitHub Pages 或双击 `site/index.html` 即可运行，无构建依赖、无外部 CDN 依赖。
   - 支持单选/多选开源 AI 项目、人数规模、新老客与 1 年/3 年周期，仅展示 `2026-12-22` 在阿里云与腾讯云官方活动页直接核实到的公开标价；未登录态需实时询价的档位明确标为「未确认」且绝不参与最低价比较。
   - 站点信息和官方核价入口位于 `site/config.js`。有明确截止日的报价按北京时间判断，到期后重新打开页面即退出比较。没有标注截止日的价格仅作历史参考。

2. **3 套开源 AI 一键 Docker 部署模板骨架（`templates/`）**
   - [`templates/n8n-cn-quick-deploy/`](./templates/n8n-cn-quick-deploy/)：n8n（官方生产稳定标签 `:stable`）+ PostgreSQL 17（新装） + 时区双配 + 防 OOM 内存约束 + 可选 Caddy 自动 HTTPS。
   - [`templates/openwebui-deepseek-deploy/`](./templates/openwebui-deepseek-deploy/)：Open WebUI 纯对接 DeepSeek / OpenAI 兼容 API（禁用本地 Ollama，支持 `:main` 与官方精简 `:slim` 镜像）。
   - [`templates/dify-cn-quick-deploy/`](./templates/dify-cn-quick-deploy/)：已针对上游 `langgenius/dify` `1.21.0`（含 `db_postgres` 服务名）完成合并配置校验的内存护栏与日志限额覆盖模板 + 2C4G 一键 4GB Swap 脚本 + 主机体检脚本。

> **验证与合规披露**：
> - 2026-12-22 在 Windows Docker Desktop（WSL 2）上分套验证，使用独立卷和本机端口。内存为 docker stats 采样，未计宿主机和虚拟机开销，未测云主机、负载峰值或长期稳定性。
> - n8n 3.7.4 搭配 PostgreSQL 17.12，新卷初始化和就绪检查通过。手动工作流计算 17 + 25 得到 42，数据库记录 success。工作流结束后两次容器合计约 788、693 MiB。此前搭配 PostgreSQL 16 的一次读数约 536 MiB，采样时点不同，不能据此比较版本性能。
> - Open WebUI 0.14.3（main 镜像）约 611 MiB。欢迎页、管理员初始化、模型列表与非流式聊天回包通过。使用本机模拟模型，未调用 DeepSeek，也未测试 slim 镜像。
> - Dify 1.21.0 使用 1 个 Celery 并发槽，15 个常驻容器合计约 2.85 GiB，另有 1 个初始化容器正常退出。安装页、API、Celery、WebSocket 握手和 Python 沙箱均通过，6 × 7 返回 42。未进行知识库导入或大模型推理。
> - 此前实测日志出现 Dify 社区心跳和 Weaviate 遥测。当前覆盖文件禁用这两项及 Next.js 遥测，未逐一审计所有出站连接。
> - 新装复制示例后使用 PostgreSQL 17。已有 16 数据卷请保留原 .env 和加密密钥，缺少 POSTGRES_MAJOR 时回退到 16。跨大版本须先备份并验证恢复，再按 [PostgreSQL 升级指南](https://www.postgresql.org/docs/17/upgrading.html) 迁移到新卷。
> - 本仓库展示的云厂商活动价格均为 `2026-12-22` 官方页面公开参考价（阿里云 99 计划规则截止 `2027-03-31`，腾讯云轻量 `lhsale` 活动至 `2026-12-30`），实际价格、库存与续费政策请以阿里云/腾讯云官方实时活动页为准。计算器直接链接官方报价页。模板 README 中单独标注的推广链接可能为维护者带来佣金。
