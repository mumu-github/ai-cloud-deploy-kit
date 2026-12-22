# MUMU 云主机选型台

跑着 n8n 的服务器，还能装下 Dify 吗？选好项目和人数，看看该留多少内存，再对照阿里云和腾讯云的套餐。

[打开选型台](https://mumu-github.github.io/ai-cloud-deploy-kit/)　·　[试算 n8n 和 Dify 同机](https://mumu-github.github.io/ai-cloud-deploy-kit/site/?projects=n8n%2Cdify&users=personal&identity=new&duration=1y)　·　[下载 ZIP](https://github.com/mumu-github/ai-cloud-deploy-kit/archive/refs/heads/main.zip)

[![选型台界面。左侧选择项目、人数和购买时长，右侧查看 CPU、内存、磁盘和两家云厂商的报价](docs/selection.png)](https://mumu-github.github.io/ai-cloud-deploy-kit/)

## 按项目找部署模板

| 想跑什么 | 先看配置 | 安装时要留意 |
| --- | --- | --- |
| [n8n + PostgreSQL](templates/n8n-cn-quick-deploy/) | [个人工作流](https://mumu-github.github.io/ai-cloud-deploy-kit/site/?projects=n8n&users=personal&identity=new&duration=1y) | 新装示例用 PostgreSQL 17。旧的 16 数据卷请先按下文的迁移说明处理。 |
| [Open WebUI 接外部 API](templates/openwebui-deepseek-deploy/) | [个人聊天](https://mumu-github.github.io/ai-cloud-deploy-kit/site/?projects=openwebui&users=personal&identity=new&duration=1y) | 先在本机创建管理员，关闭公开注册。模型推理由 API 提供方完成。 |
| [Dify 1.21.0](templates/dify-cn-quick-deploy/) | [知识库](https://mumu-github.github.io/ai-cloud-deploy-kit/site/?projects=dify&users=personal&identity=new&duration=1y) | 先加载官方 Compose 文件，再叠加本仓库的配置。两份都要用。 |

[ComfyUI](https://mumu-github.github.io/ai-cloud-deploy-kit/site/?projects=comfyui&users=personal&identity=new&duration=1y) 另有显卡需求说明。页面里的普通云主机只算调度、网关等 CPU 服务，生图所需的 GPU 要单独算。仓库里没有 ComfyUI 的部署模板。

## 怎么读报价

想在一台机器上跑几个项目，先选第一个，再打开「多项目同机」加上其他项目。点「分享配置」，同事打开链接就能看到同一组选项。

选型台先按项目和人数估算配置，再从阿里云、腾讯云的记录里找符合条件的机型。所以推荐 2 核 4 GB 时，你也可能看到 4 核 4 GB 的套餐。点开厂商名，可以看地域、首单资格和续费条件。

价格取自 [2026 年 12 月 22 日的公开报价快照](site/pricing-data.json)。只有一家标价时，另一家会标明待询价或活动已结束，两家不排名。三年总价取自三年套餐，首年优惠不会自动乘三。截图里的价格只代表截图当时的结果。

有明确截止日的报价，过期后重新打开页面就会退出比较。没有截止日的记录只供参考。下单前请到厂商页面确认账号资格、库存和续费金额。

## 这些配置怎么来的

2026 年 12 月 22 日，在 Windows 的 Docker Desktop（WSL 2）上分开跑了三套模板。下面是 `docker stats` 读数，不含宿主机和虚拟机开销。没有做云主机压测，也没测三套同机的峰值。

| 测试环境 | 容器内存采样 | 当时跑到了哪一步 |
| --- | --- | --- |
| n8n 3.7.4，PostgreSQL 17.12 | 788、693 MiB | 手动工作流算出 17 + 25 = 42，数据库里有成功记录。两次都在执行结束后读数。 |
| Open WebUI 0.14.3，`main` 镜像 | 约 611 MiB | 用本机模拟接口取到模型列表，收到非流式回复。未调用 DeepSeek，未测 `slim` 镜像。 |
| Dify 1.21.0，Celery 并发 1 | 15 个常驻容器合计约 2.85 GiB | 安装页、API、Celery、WebSocket 握手和沙箱通过。没有批量导入文档或调用模型。 |

<details>
<summary>已有数据、离线使用与推广说明</summary>

- **已有 n8n 数据**　保留原 `.env`、数据库卷和 `N8N_ENCRYPTION_KEY`。未设置 `POSTGRES_MAJOR` 时模板回退到 16。升级前请备份并验证恢复，按 [PostgreSQL 升级指南](https://www.postgresql.org/docs/17/upgrading.html) 迁到新卷。
- **Dify 出站连接**　覆盖文件关闭了社区心跳、Weaviate 和 Next.js 遥测。没有逐一审计其他出站请求。
- **离线使用**　解压 ZIP，双击 `index.html` 即可试算。离线时「复制配置」只复制摘要。在线时「分享配置」会生成带选项的链接。安装容器仍需准备 Docker 和镜像。
- **推广说明**　选型台的核价按钮直达厂商官网。三个模板说明里另有标明用途的推广链接，通过这些链接购买，维护者可能获得佣金。

</details>
