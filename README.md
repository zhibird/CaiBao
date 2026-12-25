<h1 align="center">🐟 CaiBao <sup>彩宝</sup></h1>

<p align="center">
  <strong>让客户验得清，让下一个模型接得上。</strong><br>
  桌面上的薄荷绿小猫，陪你把一次任务做到交付。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/python-3.11+-blue?logo=python">
  <img src="https://img.shields.io/badge/framework-FastAPI-009688?logo=fastapi">
  <img src="https://img.shields.io/badge/db-PostgreSQL%20|%20SQLite-336791">
  <img src="https://img.shields.io/badge/deploy-Docker-2496ED?logo=docker">
  <img src="https://img.shields.io/badge/version-0.35.0-success">
</p>

---

## 先试一次交付

**[下载彩宝交付体验包 · 0.35.0](https://raw.githubusercontent.com/zhibird/CaiBao/4d6d18883f1d3ff7895629c821fd5d4fccc0df89/examples/CaiBao-Delivery-0.35.0.zip)**　解压后双击 `00-从这里开始.html`。全程离线，无需账号或安装 Python。

客户收到两份统计表，想加一列候补人数。哪个版本要改？哪些属于原范围？等换了模型，谁还记得客户后来又说“候补先不做”？

彩宝把交付清单、逐项反馈和确认过的变更留在你的项目里。桌宠可以把一次实际任务的目标、计划与工具回执整理进私有笔记。再次开工时，选好参考版本，勾选「只带已确认项」，再把核对过的草稿交给你选择的模型。

<p align="center"><img src="./docs/media/delivery.png" alt="彩宝交付本整理青屿书店的两份 CSV 和验收要求" width="930"></p>

| 你想做什么 | 从这里开始 |
| --- | --- |
| 体验客户验收 | 在体验包中打开 `客户验收单-含原件.html`，直接预览两张表，填写反馈 |
| 整理自己的文件 | 打开 `彩宝交付本.html` 进入空白项目。已运行彩宝服务时，从工作台点「交付本」 |
| 带到工作室复用 | 在「验收模板」里挑选网站、数据、设计或脚本清单，编辑后生成自带模板的专用交付本 |
| 从源码生成 | 仓库根目录运行 `python scripts/build_delivery.py`，打开 `build/彩宝交付本.html`。只需 Python 3.11+ 标准库 |

合计不超过 8 MB 的常见图片、CSV、文本和 PDF 可随单交付。其他文件可打成 ZIP，超过打包上限时另发原件。**客户拿验收单或交付 ZIP，自己保管私有存档和原件。** [交付、变更与接力指南](docs/delivery.md)

## 桌宠与工作台

<p align="center"><img src="./caibao_pic.png" alt="彩宝桌宠" width="800"></p>

CaiBao（彩宝）是一只可以使用工具、记忆和知识库的桌面小猫。任务可以在桌宠里发起，模型、Agent App 与工具由完整工作台管理。两种界面共用运行记录和权限边界。

- 🐾 **Windows 与 macOS 桌宠** — 原创动态角色、透明置顶、拖动、摸头、隐藏和退出
- 🗣️ **设备语音** — macOS 点击说话、设备端识别、草稿确认；系统声音朗读与嘴型跟随
- 🔀 **可切换大脑** — DeepSeek 等兼容 API，或本机 Codex / Claude Code / Pi CLI；不静默替换后端
- ⏸️ **可控执行** — API 任务可停止后续步骤，记忆写入逐项审批，个人上下文按访问权限隔离

- 🤖 **Agent App Builder** — 创建/配置/发布/调用，含版本快照
- 🧠 **Function Calling 引擎** — 自实现 OpenAI 兼容 tool_calls 多轮循环
- 📡 **可恢复任务** — 后台执行与持久 SSE 事件，断线接回文字、工具进度与审批；任务历史只读查看
- 🧾 **执行回执** — API 工具整轮共用预算，审批不重置次数；失败、拒绝与未执行提议如实记录
- 🗂️ **任务计划卡** — 复杂任务可展示模型报告的步骤，断线和历史保留；计划勾选与实际执行结果分别呈现
- 📚 **RAG 知识库** — 上传 PDF/Word/Excel/图片，Agent 回答带来源追溯
- 🔧 **工具注册表** — 内置 + MCP 协议 + 插件，统一管理权限和危险等级
- 🔒 **安全边界** — 危险操作需确认 + dry_run 预览 + max_tool_calls 预算
- 🎭 **双人格** — Web 端企业助手 / QQ Bot 闲聊伙伴，按渠道自动切换
- 🧩 **插件系统** — 事件总线 + 生命周期钩子 + 工具拦截器
- 📝 **多层记忆** — 会话记忆 / 记忆卡 / 知识库，三级沉淀
- 🧪 **双评测体系** — Agent Eval + App Eval，7 项指标自动输出报告

---

## 架构

```mermaid
flowchart LR
    A["Frontend Workbench"] --> B["Agent App API"]
    B --> C["AgentAppService"]
    C --> D["App Config + Version Snapshot"]
    C --> E["AgentService Planner / Workflow Runner"]
    E --> F["RAG / Memory / Library"]
    E --> G["Tool Plugin Registry"]
    G --> H["ToolService Executor"]
    E --> I["Trace Store"]
    F --> J["Final Answer + Sources"]
    H --> J
    I --> J
```

六层结构：**API** → **Service**（Agent 引擎 / RAG / LLM 路由）→ **Tool**（注册 + MCP + 安全预检）→ **Data**（PostgreSQL / SQLite + Alembic）→ **Event**（事件总线 + 插件）→ **Frontend**（纯 HTML/CSS/JS）

---

## 快速开始

### Windows x64

在 [CaiBao CI](https://github.com/zhibird/CaiBao/actions/workflows/ci.yml) 里选择包含 0.35 的成功构建，下载 `CaiBao-Windows-x64`，完整解压内层 ZIP。`CaiBao.exe` 使用 WebView2，右键通知区小猫可打开交付本和工作台。程序未签名，系统限制启动时可用 `Browser.cmd` 进入浏览器版，也可直接打开同目录的离线交付本。

从源码启动浏览器版可以在 PowerShell 运行以下命令。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\scripts\run-local.cmd --page delivery
```

### macOS 桌宠

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./scripts/run-macos.sh
```

点击「聊一会儿」登录本地账号。没有模型密钥时明确使用演示模式；接入真实模型可参考 [`config/deepseek.env.example`](config/deepseek.env.example) 与 [桌宠使用说明](docs/companion.md)。隐藏／退出按钮在桌宠左上角，快捷键为 **⌘W／⌘Q**。

只用网页版：`./scripts/run-local.sh`，打开 `http://127.0.0.1:8000/companion`。构建出的 `.app` 需要本地服务，尚未包含独立 Python 运行时。

### Docker 工作台

```bash
cp .env.example .env   # 修改 AUTH_JWT_SECRET / POSTGRES_PASSWORD / LLM_API_KEY
docker compose up --build -d
```

浏览器打开 `http://localhost:8000/`，健康检查 `http://localhost:8000/api/v1/health`。

容器内包含 PostgreSQL 16 + Alembic 自动迁移 + Tesseract OCR（中文）。

### 本地 Python

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
./scripts/run-local.sh --open
```

> 详见 [`LOCAL_DEV_RUNBOOK.md`](LOCAL_DEV_RUNBOOK.md)

---

## 集成

| 集成 | 说明 |
|------|------|
| 🐧 **QQ Bot** | NapCat + QQ 官方双通道，群聊/私聊多轮对话，SSE 流式 |
| 🔗 **MCP 协议** | JSON-RPC 2.0 stdio 客户端，自动发现、命名空间隔离、工具白名单、手动重载 |
| 🌐 **Web 搜索** | Exa / Brave / Tavily + web_fetch（SSRF 防护） |
| 📁 **文件 / Shell** | 沙箱文件读写 + 命令执行（Shell 默认关闭） |
| 🖥️ **CLI 编码代理** | Claude Code / Codex / Pi 三后端，run_mode 一键委派，JSONL 事件流映射 SSE（默认关闭） |

<details>
<summary><b>启用 MCP</b></summary>

```bash
# 1. MCP 服务器依赖（官方 MCP SDK，仅 mcp-servers/ 下的服务器需要）
pip install -r mcp-servers/requirements.txt

# 2. 配置服务器列表（内置 utils 示例开箱即用）
cp config/mcp_servers.example.json config/mcp_servers.json

# 3. .env 中开启总开关
echo 'MCP_ENABLED=true' >> .env
```

启动后调用 `POST /api/v1/mcp/servers/reload`（dev-admin）或任意 Agent 对话即可完成连接；
`GET /api/v1/mcp/servers` 查看状态，`GET /api/v1/mcp/tools` 查看以 `mcp__{server}__{tool}` 命名的工具。
添加第三方服务器只需在 `config/mcp_servers.json` 的 `servers` 数组中追加 stdio 命令条目。

> 适用于本地 Python 运行。配置中的相对路径（`command`、`cwd`、`MCP_CONFIG_PATH`）以仓库根目录为基准解析；
> Windows 下 `command` 请改为 `.venv/Scripts/python.exe`。
> Docker 镜像暂未打包 `mcp-servers/` 与 MCP 依赖，容器内启用 MCP 需自行扩展镜像。

</details>

<p align="center">
  <img src="./qqbot_demo.jpg" alt="QQ Bot 效果" width="360">
</p>

---

## 评测

Agent Eval + App Eval 双评测，自动输出 7 项指标报告：

`task_success_rate` · `tool_selection_accuracy` · `parameter_accuracy` · `grounded_answer_rate` · `dangerous_action_block_rate` · `avg_latency_ms` · `avg_steps`

```bash
python scripts/agent_eval.py --base-url http://127.0.0.1:8000 \
  --user-id test --password pass --register \
  --dataset docs/agent_eval/dataset_minimal.json --output-dir docs/agent_eval/run
```

---

## 技术栈

**Python 3.11+** · **FastAPI** + Uvicorn · **PostgreSQL / SQLite** + SQLAlchemy 2.0 + Alembic · **JWT** + bcrypt · 自实现 OpenAI 兼容 LLM 客户端（DeepSeek / Qwen / 任意兼容方）· 自实现 MCP 客户端 · 自实现向量检索 · **纯 HTML/CSS/JS 前端** · Tesseract OCR 中文 · Docker 多阶段构建

> 💡 零 AI 框架依赖：没有 LangChain、LlamaIndex、sentence-transformers。Agent 引擎、RAG 链路、MCP 客户端全部自主实现。

---

## 近期更新

- **v0.35.0** — 离线交付本、可复用的工作室模板、变更确认和跨模型接力，新增 Windows 桌宠。[更新日志](changelogs/0.35.0.md)
- **v0.34.0** — 持久任务计划、API 有界计划工具与 CLI 原生计划投影；[计划说明](docs/agent-task-plans.md) · [更新日志](changelogs/0.34.0.md)
- **v0.33.0** — 可信执行回执、整轮工具预算与审批续接收敛；[执行说明](docs/agent-execution-receipts.md) · [更新日志](changelogs/0.33.0.md)
- **v0.32.0** — 原生设备端语音回合，识别先进入草稿，确认发送后再执行；[语音说明](docs/companion-voice.md) · [更新日志](changelogs/0.32.0.md)
- **v0.31.0** — 跨 API／CLI 对话衔接、真实运行身份、有界上下文与会话互斥；[连续性设计](docs/backend-continuity.md) · [更新日志](changelogs/0.31.0.md)
- **v0.30.0** — 桌宠记忆小本、明确保存和更正、背景文本编辑与并发保护；[记忆使用说明](docs/companion-memory.md) · [更新日志](changelogs/0.30.0.md)
- **v0.29.0** — 后台任务与持久事件、断线接回、只读任务历史、幂等提交和精确审批；[运行模块设计](docs/agent-task-lifecycle.md) · [更新日志](changelogs/0.29.0.md)
- **v0.28.0** — macOS 桌宠、系统语音、状态表情、伙伴会话与记忆审批、API／CLI 后端选择、协作式停止和访问隔离加固；[使用说明](docs/companion.md) · [更新日志](changelogs/0.28.0.md)

- **v0.27.0** — 发布整理：未知 `run_mode` 改为显式 400、模式白名单单一事实来源、Compose 透传 `CLI_AGENT_*`、仓库卫生清理
- **v0.26.0** — CLI 编码代理后端：Claude Code / Codex / Pi 以 `run_mode` 接入 Agent 引擎，多轮会话续接 + SSE 流式 + 执行轨迹持久化
- **v0.25.0** — MCP 链路打通：官方 SDK 服务器（mcp-servers/utils）+ clientInfo 协议修复 + UTF-8/超时/路径健壮性修复
- **v0.24.7** — HTTP 重试基础设施（指数退避 + jitter），接入 Exa / Brave / Tavily
- **v0.24.6** — B站工具 + `max_tool_calls` 预算 + DeepSeek reasoning_content 流式适配
- **v0.24.5** — QQ Bot 频道消息格式修复
- **v0.24.1** — 双人格 Persona 系统（企业助手 + 闲聊伙伴）
- **v0.19.0** — Agent 引擎现代化：Function Calling + SSE 流式 + LLM Router + App 工作台

[完整 changelog →](changelogs/)

---

## 参考

产品与架构参考 [AIRI](https://github.com/moeru-ai/airi)、[goose](https://github.com/aaif-goose/goose)、[Puck](https://github.com/desFernan/puck-mac) 和 [Open-LLM-VTuber](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber)。本轮使用原创角色，没有复制其代码或美术素材；[设计取舍](docs/companion.md#参考与设计取舍)。

[`LOCAL_DEV_RUNBOOK.md`](LOCAL_DEV_RUNBOOK.md) · [`design/`](design/) · [`docs/`](docs/) · [`changelogs/`](changelogs/) · [`qqbot_adapter/`](qqbot_adapter/)

---

<p align="center">
  <sub>Made with ❤️ by <a href="https://github.com/zhibird">zhibird</a></sub>
</p>
