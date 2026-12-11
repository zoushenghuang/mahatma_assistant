# mahatma_assistant

一个自研的 AI 聊天助手（学习 Demo）：覆盖 **文档上传 / RAG 检索 → Function Calling → MCP 工具自动发现 → 多轮记忆 → SSE 流式输出** 的完整闭环，并带有账号体系与多会话管理。

部署、生产环境配置与 Electron 安装包现状请见[部署与桌面端打包指南](docs/DEPLOYMENT.md)。

## 功能特性

- **账号体系**：注册 / 登录 / 找回密码（JWT 鉴权，密码加盐哈希），会话与消息按用户隔离
- **自带 Key**：每个用户在「我的 Key」里填写自己的 DeepSeek Key，AES-256-GCM 加密落库，只回传脱敏值
- **多会话**：新建 / 切换 / 删除会话，首条消息自动生成会话标题，历史消息持久化到 MySQL
- **流式对话**：后端 SSE 逐 token 推送，前端边生成边渲染，可随时中断
- **Markdown 与代码高亮**：回答实时渲染 Markdown（标题 / 列表 / 表格 / 引用 / 链接），代码块语法高亮并支持一键复制，配色随浅色 / 深色主题切换
- **重新生成 / 编辑重发**：对回答可重新生成，对提问可就地编辑后重发；后端会丢弃该消息之后的记录再重跑，保证上下文不被污染
- **真实天气 + 定位**：内置本地工具 `getWeather`，可直接查询**用户当前位置**（如「长沙岳麓区」）或指定城市的实时天气、多天预报与穿衣建议；位置由浏览器 `geolocation` 上报，天气数据源支持高德（配置 `AMAP_KEY`）或 Open-Meteo（免 Key 自动兜底），工具调用过程在界面上以卡片展示
- **MCP 集成**：启动时通过 stdio 拉起 `server-everything` 子进程，自动发现第三方工具并转成 OpenAI 工具格式，与本地工具一起交给模型
- **向量知识库（混合检索）**：上传 `txt / md / json / csv / pdf / docx` 等文档，解析切分后同步生成 embedding 存入 MySQL；对话时通过 `searchKnowledge` 工具做**向量余弦召回 + 关键词召回 + RRF 融合**，文档与检索结果严格按用户隔离。支持 `hash / openai / ollama` 三种向量后端，可在知识库页面重建索引
- **文档在线预览**：上传后点开任意文档即可查看——「全文」支持关键字高亮与上下跳转，「切片」可查看 RAG 实际入库的片段，「原文件」对 PDF / 图片内联渲染并支持下载；原始文件落盘保存，删除文档时一并清理
- **用量可视**：每轮对话结束展示本次消耗的 token（含工具循环多轮请求的累加值，悬停可看输入/输出明细）
- **Mock 模式**：设置 `MOCK_LLM=1` 无需真实 Key 即可跑通全链路

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 18 + TypeScript + Vite + TailwindCSS + Ant Design 5 |
| 后端 | Node.js（原生 `http`，无框架）+ TypeScript + tsx |
| 模型 | DeepSeek（`deepseek-chat`）via LangChain / `@langchain/deepseek` |
| 工具 | 原生 Function Calling + `@modelcontextprotocol/sdk` |
| 存储 | MySQL 8（`mysql2` 连接池，启动时自动建库建表；切片向量存 `MEDIUMBLOB`） |
| 向量 | 可插拔 Embedding：`hash`（离线）/ `openai` 兼容接口 / `ollama` |

## 目录结构

```
backend/
  src/
    index.ts        # 入口：建表 → 连 MCP → 初始化 Agent → 起服务 → 优雅退出
    config.ts       # 环境变量集中管理
    weather.ts      # 真实天气与定位（高德 / Open-Meteo 双数据源）
    server.ts       # HTTP 路由与 SSE 对话接口
    auth.ts         # 注册/登录/找回密码 + JWT
    db.ts           # MySQL 数据层（users / sessions / messages / documents / doc_chunks）
    agent.ts        # LangChain Agent：工具绑定 + 流式执行
    llm.ts          # 按用户 Key 创建模型（含 Mock 模式）
    history.ts      # 会话历史 ↔ 模型上下文
    embedding.ts    # 向量化：hash / openai / ollama + 余弦相似度 / 向量编解码
    knowledge.ts    # 混合检索：文件解析 + 文本分块 + 向量召回 + 关键词 RRF
    crypto.ts       # 密码哈希、Key 加解密、脱敏
    tools/          # localTools / knowledgeTool（RAG 检索）/ mcpTools（MCP Client）/ tools（合并与分发）
  .env.example      # 环境变量模板
frontend/
  src/
    app/
      App.tsx                 # 应用入口：登录态校验 + 页面切换
    api/
      client.ts               # Token / JSON 请求 / 二进制请求 / SSE 解析
      types.ts                # 接口领域类型
      auth.ts user.ts sessions.ts documents.ts chat.ts
      index.ts                # 聚合导出 api 对象
    components/
      icons/index.tsx         # 统一 SVG 图标库
      ui/                     # Modal / CopyButton / ErrorBoundary
    features/
      auth/                   # 登录 / 注册 / 找回密码
      chat/                   # 聊天域
        ChatPage.tsx          # 布局与弹窗编排
        useChatController.ts  # 会话 / 消息 / SSE / 工具日志状态
        components/           # Header / Sidebar / MessageList / Composer ...
      knowledge/              # 知识库：上传、列表、文档预览
      api-key/                # 「我的 Key」
      settings/               # 主题 / 语言 + i18n 词典
    shared/
      config/env.ts           # VITE_API_BASE
      hooks/                  # useGeolocation / useAutoScroll / useOnClickOutside
      lib/                    # format / errors
    styles/index.css          # 设计令牌与全局样式
  eslint.config.js            # ESLint 9 flat config
  .prettierrc.json            # 代码格式化规则
  .env.example                # VITE_API_BASE / VITE_PROXY_TARGET
```

**前端架构约定**

- 按业务域划分 `features/*`，状态与 UI 内聚，跨域复用才下沉到 `components/` 或 `shared/`。
- 所有跨目录引用使用 `@/` 别名（`tsconfig` 与 `vite.config.ts` 已同步配置）。
- 接口按领域拆文件，统一从 `@/api` 导入；新增接口只需加对应模块函数。
- 全局 UI 原子组件放 `components/ui`，图标统一收敛到 `components/icons`。
- 交互组件统一用 Ant Design（`AntdProvider` 注入主题与 locale），布局和视觉仍由 Tailwind 设计令牌控制。
- 文案只改 `features/settings/i18n/zh.ts`，`en.ts` 有类型约束，漏翻会直接报错。

## 快速开始

### 桌面版 / 网页版开发

在项目根目录运行以下命令：

```bash
npm install --prefix frontend
npm run dev:desktop # Electron 桌面窗口 + 本地后端 + Vite
npm run dev:web     # 仅启动网页前端；后端需另行启动
```

桌面版提供 Chat、Agent、知识库三个工作区，Agent 使用系统文件夹选择器访问项目目录；Web 版提供 Chat 和知识库工作区。两个版本均可拖动左侧分栏调整宽度，知识库以主页面展示。

### 1. 前置条件

- Node.js ≥ 18
- 可用的 MySQL（后端首次启动会自动建库建表）
- 一个 DeepSeek API Key（或直接用 Mock 模式）

### 2. 配置环境变量

```bash
cd backend
cp .env.example .env   # 然后按需修改
```

主要配置项：

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `DEEPSEEK_BASE_URL` | OpenAI 兼容 Base URL | `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | 模型名（`deepseek-chat` 支持工具调用） | `deepseek-chat` |
| `PORT` | 后端端口 | `3001` |
| `AUTH_SECRET` | JWT 签名密钥，**生产必须修改** | 开发默认值 |
| `MYSQL_*` | MySQL 主机 / 端口 / 用户 / 密码 / 库名 | 127.0.0.1:3306 / agent_demo |
| `MOCK_LLM` | 设为 `1` 开启 Mock 模式，无需 Key | 不开启 |
| `AMAP_KEY` | 高德地图 Web 服务 Key，配置后天气 / 定位走高德（国内更稳、可精确到区县） | 空（自动降级为免 Key 方案） |
| `EMBEDDING_PROVIDER` | 向量后端：`hash` / `openai` / `ollama` | `hash` |
| `EMBEDDING_MODEL` | 向量模型，如 `BAAI/bge-m3`（SiliconFlow）或 `bge-m3`（Ollama） | 空 |
| `EMBEDDING_BASE_URL` | openai 填到 `/v1`；ollama 填 `http://127.0.0.1:11434` | 空 |
| `EMBEDDING_API_KEY` | openai 兼容接口的 Key | 空 |
| `EMBEDDING_DIM` | hash 模式向量维度 | `1024` |
| `EMBEDDING_MIN_SCORE` | 向量召回最低余弦相似度 | `0.2` |

### 3. 启动

```bash
# 后端（http://localhost:3001）
cd backend && npm install && npm run dev

# 前端（http://localhost:5173，已配置 /api 代理到 3001）
cd frontend && npm install && npm run dev
```

可选：

```bash
cd backend && npm run seed        # 写入演示账号与会话（demo/demo1234、wukong/wukong1234）
cd backend && npm run typecheck   # 后端类型检查

cd frontend && npm run typecheck  # 前端类型检查
cd frontend && npm run lint       # ESLint
cd frontend && npm run format     # Prettier 格式化
cd frontend && npm run build      # 类型检查 + 生产构建（已做 vendor 分包）
```

> 首次启动会通过 `npx` 拉取 `@modelcontextprotocol/server-everything`，需要一点时间；若拉取失败会降级为仅本地工具，不影响主流程。

## 接口一览

公开接口：

- `GET /api/health`
- `POST /api/auth/register`、`POST /api/auth/login`
- `POST /api/auth/forgot-password`、`POST /api/auth/reset-password`

需登录（`Authorization: Bearer <token>`）：

- `GET /api/auth/me`
- `GET|PUT|DELETE /api/user/api-key`
- `GET /api/sessions`、`POST /api/sessions`、`DELETE /api/sessions/:id`
- `GET /api/sessions/:id/messages`
- `GET /api/documents`、`POST /api/documents`（body: `{ filename, mime, data(base64) }`）、`DELETE /api/documents/:id`
- `POST /api/documents/reindex`（切换 embedding 模型后重建全部文档的向量索引）
- `GET /api/documents/:id`（元信息 + 全文，超长截断）、`GET /api/documents/:id/text`（完整纯文本）、`GET /api/documents/:id/chunks`（切片列表）、`GET /api/documents/:id/file`（原始文件，PDF / 图片内联）
- `POST /api/chat`（SSE，body: `{ sessionId, message, location? }`；`location` 为浏览器上报的当前位置 `{ latitude, longitude }`，用于查询当前位置天气）

## 注意事项

- 本项目为学习 / 演示用途，`AUTH_SECRET` 在生产环境必须替换为随机长字符串。
- 用户的 API Key 加密存储且只用于本人会话，服务端不再持有全局 Key。
- `backend/data/` 下的数据库文件为本地运行产物，不需要提交。
- 天气功能依赖浏览器定位：`navigator.geolocation` 仅在 `localhost` 或 **HTTPS** 页面可用；用户拒绝授权或环境不支持时，助手会改为询问城市名。
- 未配置 `AMAP_KEY` 时，定位与天气自动使用 Open-Meteo / OpenStreetMap（均免 Key）；如需更稳定的国内访问与区县级精度，建议申请高德 Web 服务 Key。

### 向量知识库说明

- 默认 `EMBEDDING_PROVIDER=hash`：本地特征哈希向量，**零依赖、离线可跑，但不是语义模型**，适合没有额外 Key 时体验完整链路。
- 真正语义检索二选一：
  - **OpenAI 兼容接口**（推荐 SiliconFlow）：`EMBEDDING_PROVIDER=openai`、`EMBEDDING_BASE_URL=https://api.siliconflow.cn/v1`、`EMBEDDING_MODEL=BAAI/bge-m3`、`EMBEDDING_API_KEY=...`
  - **本地 Ollama**：`ollama pull bge-m3`，然后 `EMBEDDING_PROVIDER=ollama`、`EMBEDDING_BASE_URL=http://127.0.0.1:11434`、`EMBEDDING_MODEL=bge-m3`
- 切换 embedding 模型后，旧向量维度/模型不兼容：打开知识库页面点击「重建索引」即可全量重算。
- Embedding 服务不可用时，上传仍会成功，文档自动降级为关键词检索；知识库列表会标记「关键词」。

## 演进路线（通用能力）

② 流式 Markdown/代码高亮 + 重新生成/编辑重发（体验刚需，性价比最高）
③ 多 MCP Server 接入 + 管理界面（把"自动发现工具"这个亮点做实）

A 档 · 低成本、高感知（先做这些，演示效果立竿见影）
功能	亮点	对标	难度
Artifacts 画布	右侧分栏实时预览模型输出的 HTML/图表/Mermaid/代码，边聊边看	Claude Artifacts	★★
联网搜索	给 Agent 加 webSearch 工具，补齐实时信息，回答带引用来源	Perplexity	★★
消息引用 + 多模型切换	支持 @ 引用历史消息、在 DeepSeek/其它模型间切换对比	ChatGPT	★★
Prompt 模板 / 我的助手	用户自建带人设+工具的"助手"（对标 GPTs），一键开聊	GPTs / Coze	★★
你已有的工具注册表（getAllTools/dispatchTool）让新增工具几乎零成本，联网搜索是性价比最高的一步。

B 档 · 智能体能力跃迁（最能体现"Agent"，也是面试/答辩的加分项）
功能	亮点	对标	难度
多智能体协作	Planner 拆解任务 → Executor 执行 → Critic 反思重试，引入 LangGraph 状态图	Manus / AutoGen	★★★★
深度研究（Deep Research）	一个指令触发"自主多轮检索 + 交叉验证 + 生成带引用长报告"，非常出片	ChatGPT Deep Research	★★★
代码解释器	接一个 Python 沙箱，模型写代码→执行→画图/算数再回填	ChatGPT Code Interpreter	★★★
长期记忆（Memory）	跨会话抽取用户偏好/事实存库，下次自动带入，不再"每次都失忆"	ChatGPT Memory	★★★
RAG 升级	换 embedding 向量库 + 混合检索(BM25+向量) + rerank，替代当前关键词检索	通用	★★★
你项目里最大的"技术洼地"是当前 RAG 用关键词打分。补上向量检索，是"从 Demo 到像样"的关键一步。深度研究则是把已有的"工具循环 + 搜索"组合起来就能出的亮点。

C 档 · 自动化能力（正好命中你想要的"自动化工具"方向）
这块你目前完全是空白，也最契合作品定位：

功能	亮点	对标	难度
定时任务 / 计划触发	"每天早上 8 点自动搜索行业新闻 + 生成简报推给我"，cron + Agent	ChatGPT Tasks	★★★
可视化工作流编排	拖拽节点（LLM / 工具 / 条件 / 循环）编排自动化流程	Dify / n8n	★★★★
触发器事件	Webhook / 文件上传 / 邮件到达 → 触发 Agent 处理	Zapier	★★★
主动式 Agent	后台常驻，发现条件满足主动给用户发消息/通知	Operator / Manus	★★★★
你的架构天然适合：每个"定时任务"就是「一个会话 + 一个计划时间 + 一个指令」，复用现有 Agent 和记忆即可。这块做出来，项目就从"聊天助手"升级成"自动化 Agent 平台"，区分度极大。

D 档 · 多模态与前沿（预算/时间够再上）
语音对话：ASR 输入 + TTS 输出，对标 ChatGPT Voice
文生图 / 图生图：接入图像生成工具，能"画图给你看"
MCP 生态深化：从官方示例换成真实 Server（文件系统、GitHub、数据库），并支持多 Server 管理 + 用户自定义配置
多模态输入：图片理解（DeepSeek 暂不支持，但可路由到支持 VL 的模型）
分享/协作：会话分享链接、只读导出

## 知识库专项对标与亮点规划

### 当前能力盘点

| 能力 | 现状 |
| --- | --- |
| 文档接入 | txt / md / json / csv / pdf / docx / 代码文件，单文件 8MB |
| 处理链路 | 解析 → 切块（700 字 / 80 字重叠）→ MySQL 落库 |
| 检索 | 中文 2-gram + 英文分词的关键词打分，TopK=4 |
| 在线查看 | 全文（搜索高亮）/ 切片 / 原文件（PDF、图片内联）/ 下载 / 删除清理 |
| 数据隔离 | 文档、切片、检索结果全部按 `user_id` 隔离 |

### 与第一梯队产品的差距

| 对标产品 | 它最强的地方 | 值得借鉴的点 |
| --- | --- | --- |
| NotebookLM | 每个结论都能点回原文，多文档交叉对比 | **引用溯源 + 原文定位**是知识库的信任基础 |
| Perplexity | 回答天然带来源列表与追问 | 来源卡片、按文档再追问 |
| RAGFlow | 深度文档解析（版面 / 表格 / OCR）、切片可视化 | 解析质量与切片可调，决定 RAG 上限 |
| Dify / Coze | 分段规则、召回测试、元数据过滤 | 「召回测试」页面能直接展示检索效果 |
| Glean / Onyx | 企业连接器、权限继承、混合检索 | 多数据源 + ACL + BM25/向量混合 |
| 飞书知识库 | 空间 / 节点 / 协同 / 权限 | 多知识库、目录树、分享协作 |
| ChatGPT Projects | 文件与指令绑定到项目 | 会话级绑定知识库范围 |

### 优先级路线

**P0 · 补短板（演示前必做）**

1. **引用溯源**：`searchKnowledge` 返回 `documentId / chunkIndex`，前端把工具结果渲染成来源卡片，点击直接打开预览器并高亮命中的片段。这是投入产出比最高的一步，直接把「能答」升级为「可信」。
2. **混合检索**：BM25 + 向量召回 + rerank。DeepSeek 没有 embedding 接口，可接 BGE-M3 / bge-large-zh（本地或第三方 embedding 服务），保留关键词兜底。
3. **多知识库 / 集合**：用户可建多个知识库并给会话绑定范围，避免所有资料混在一起互相干扰。
4. **异步解析队列**：大文件与批量上传改为后台任务，状态 `pending → parsing → ready / failed`，支持失败重试与进度展示。

**P1 · 拉开差距**

- **结构化解析**：PDF 版面与表格、Excel 按 Sheet 拆分、扫描件 OCR，避免「PDF 解析出来是一坨」。
- **切片可视化调优**：在预览器里展示切片边界，支持按标题/段落/父子块切分，并重新索引。
- **查询改写 + 多路召回**：先改写问题再检索，命中不足时明确说「资料里没有」，降低幻觉。
- **检索评测集**：准备 20 条 QA，统计 Recall@K、引用准确率、平均耗时，形成可量化指标（答辩 / 面试非常加分）。
- **文档管理**：重命名、批量删除、重复文件检测、重新解析。

**P2 · 做成平台亮点**

- **知识库即 MCP Server**：把 `searchKnowledge` 暴露成 MCP 工具，其他 Agent 也能接入你的知识库，与现有 MCP 能力形成闭环，演示效果很强。
- **连接器**：网页抓取、GitHub、飞书 / Notion 导入，从「上传文件」升级为「接数据源」。
- **分享与权限**：知识库分享链接、只读成员、文档级 ACL。
- **多模态知识库**：图片 OCR / VLM 描述、音视频转写后入库。

### 演示脚本（把亮点讲出来）

1. 上传一份 PDF，点开预览，展示「全文 / 切片 / 原文件」三个视角与切片边界。
2. 在对话里提问，回答下方出现来源卡片。
3. 点击来源 → 打开原文并高亮命中段落（证明「不是编的」）。
4. 追问一个文档里没有的问题，助手明确回答「资料中未提及」。
5. 展示检索评测面板（Recall@K、耗时、token 成本），把「效果」变成「数字」。

一句话定位：**不是一个会聊天的机器人，而是一个可溯源、可评测、可接入的个人知识库 Agent。**

给工具补 schema、权限级别和确认流程。-验证方式 直接输入“用 MCP 的 echo 工具输出 permission-test-123”
给一次对话增加 runId 与执行步骤记录。
给知识库答案增加来源卡片和原文定位。
选定一个多步骤场景，补完成检查、失败恢复和成功率统计。
