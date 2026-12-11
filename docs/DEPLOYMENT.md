# 大圣助手部署与桌面端打包指南

本文档说明当前仓库可以直接执行的 Web 生产部署流程，以及 Electron 桌面安装包的当前状态和打包前置工作。命令均从项目根目录 `/Users/zoushenghuang/demo/agent_demo/mahatma_assistant` 执行，生产服务器建议使用 Linux、Node.js 18 或更新版本、MySQL 8。

## 1. 当前可以部署什么

| 目标 | 当前状态 | 说明 |
| --- | --- | --- |
| Web 版 | 可以部署 | Vite 可以生成静态文件；后端独立运行，通过 Nginx 将 `/api` 转发到后端。 |
| Electron 开发版 | 可以运行 | `npm run dev:desktop` 同时启动本地后端、Vite 和 Electron。 |
| Electron Windows `.exe` 安装包 | 暂不支持 | 仓库尚未配置 Electron 打包器和 Windows 安装包目标。 |
| Electron macOS `.dmg` 安装包 | 暂不支持 | 同上；Electron 当前固定加载开发地址 `http://localhost:5173`，打包后该地址不存在。 |

**不要直接对当前 Electron 目录运行 `electron-builder` 并分发。** 当前即使临时生成安装包，安装后也会尝试打开开发服务器地址。并且 Agent 工具必须在用户电脑上运行，才能访问本机项目目录；只把 Electron 页面连到云端后端，会让 Agent 在云服务器上找项目路径，而不是用户电脑。

## 2. 架构和数据位置

- **Web 前端**：`frontend/dist` 静态文件，由 Nginx 或其他静态站点服务托管。
- **API 后端**：`backend/src/index.ts`，监听 `PORT`，连接 MySQL 并提供 `/api` 服务。
- **MySQL**：账号、会话、聊天记录、知识库元数据和文档切片保存在数据库。
- **知识库原文件**：默认在 `backend/data/uploads`，也可以用 `UPLOAD_DIR` 指向持久化目录。该目录必须纳入备份。
- **DeepSeek Key**：由每位用户在产品的「我的 Key」中填写，服务端加密后写入数据库；不要把个人 Key 写进前端环境变量。
- **Agent**：通过本机后端的文件工具读写选择的项目目录。云端 Web 版本不提供 Agent 模式；要发布本机 Agent，需要 Electron 同时具备本机后端运行能力。

## 3. Web 版生产部署

### 3.1 准备 MySQL

在生产 MySQL 创建数据库和专用账号。后端首次启动会自动建表和执行幂等升级，因此账号需要对目标数据库有建表、修改表结构、索引和读写权限。生产环境不要使用 MySQL `root` 账号。

例如（请替换账号密码；如果数据库已提前创建，也可跳过 `CREATE DATABASE`）：

```sql
CREATE DATABASE agent_demo
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER 'mahatma_app'@'应用服务器地址' IDENTIFIED BY '替换为强密码';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON agent_demo.* TO 'mahatma_app'@'应用服务器地址';
FLUSH PRIVILEGES;
```

如果数据库账号没有建库权限，数据库必须提前建立；应用账号仍要有 `agent_demo.*` 的表结构迁移和数据读写权限。

### 3.2 配置后端环境

```bash
cd backend
cp .env.example .env
```

至少修改以下值：

```dotenv
PORT=3001
AUTH_SECRET=替换为随机长密钥
MYSQL_HOST=MySQL地址
MYSQL_PORT=3306
MYSQL_USER=mahatma_app
MYSQL_PASSWORD=替换为MySQL密码
MYSQL_DATABASE=agent_demo
UPLOAD_DIR=/var/lib/mahatma-assistant/uploads
```

生成随机 JWT 密钥的示例：

```bash
openssl rand -hex 32
```

将输出填入 `AUTH_SECRET`。生产环境不能保留示例默认值。`UPLOAD_DIR` 应指向有写权限且不会随应用发布覆盖而删除的持久化目录。

部署后保持 `AUTH_SECRET` 稳定；更换它会使已有登录令牌失效，并可能导致数据库中已加密保存的用户模型 Key 无法解密。

可选配置：

- `AMAP_KEY`：使用高德天气与定位服务时设置。
- `EMBEDDING_PROVIDER=hash`：默认离线关键词/哈希向量模式。若启用语义向量，根据 `.env.example` 配置 `openai` 或 `ollama` 的模型地址与密钥。
- `DEEPSEEK_MODEL`、`DEEPSEEK_BASE_URL`：需要更换模型或兼容服务地址时设置。
- `MOCK_LLM=1`：仅用于演示或本地联调，不要作为真实生产问答服务配置。

后端配置有用户 Key 存储密钥、数据库凭据和服务设置。不要提交 `.env` 到 Git，也不要在构建前端时把这些后端变量传给 Vite。

### 3.3 安装并启动后端

```bash
cd backend
npm ci
npm run typecheck
npm start
```

看到类似 `[Server] 后端已启动: http://localhost:3001` 后，表示 HTTP 服务已启动。首次启动会连接 MySQL、自动创建应用所需表并执行数据库升级。部署机器需要能访问配置的 MySQL。

MCP 示例服务使用 `npx` 启动 `@modelcontextprotocol/server-everything`。服务器需要安装 Node.js 和 npm，并能访问 npm registry；如果 MCP 启动失败，后端会记录错误并降级为不含 MCP 的本地工具继续运行。

### 3.4 构建前端

在项目根目录：

```bash
cd frontend
npm ci
VITE_API_BASE=/api npm run build
```

产物位于 `frontend/dist`。`VITE_API_BASE` 是前端**构建时**的配置；使用同源 Nginx 代理时保持 `/api` 即可。不要将 API 密钥、数据库密码或 `AUTH_SECRET` 写入 `VITE_*` 变量，因为它们会进入浏览器可读取的静态文件。

### 3.5 Nginx 配置示例

将前端 `dist` 目录部署到 `/srv/mahatma-assistant/frontend`，下面示例将 `/api` 代理到同机后端。请把域名、证书路径替换为实际值，并先配置 HTTPS 证书。

```nginx
server {
    listen 443 ssl http2;
    server_name assistant.example.com;

    ssl_certificate     /etc/letsencrypt/live/assistant.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/assistant.example.com/privkey.pem;

    root /srv/mahatma-assistant/frontend;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:3001/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        client_max_body_size 25m;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}

server {
    listen 80;
    server_name assistant.example.com;
    return 301 https://$host$request_uri;
}
```

`proxy_buffering off` 和较长的读取超时用于 SSE 流式对话。附件请求较大，Nginx 的 `client_max_body_size` 不能低于应用允许的请求大小。后端端口不应直接暴露公网；只允许本机 Nginx 访问 3001，并在云防火墙/系统防火墙中限制数据库访问来源。

> 该后端目前对开发环境设置了宽松 CORS 响应头。生产部署建议使用上面的同源 `/api` 反向代理，并在后续上线加固中将 CORS 来源限制为正式域名。

### 3.6 用 systemd 保持后端运行（Linux 示例）

创建 `/etc/systemd/system/mahatma-assistant.service`：

```ini
[Unit]
Description=Mahatma Assistant API
After=network.target

[Service]
Type=simple
User=mahatma
Group=mahatma
WorkingDirectory=/srv/mahatma-assistant/backend
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm start
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=/var/lib/mahatma-assistant

[Install]
WantedBy=multi-user.target
```

确认 `WorkingDirectory`、Node/npm 实际路径、Linux 用户和 `UPLOAD_DIR` 与部署机器一致。`.env` 放在后端工作目录且权限应限制为服务账号可读：

```bash
sudo chown -R mahatma:mahatma /srv/mahatma-assistant/backend /var/lib/mahatma-assistant
sudo chmod 600 /srv/mahatma-assistant/backend/.env
sudo systemctl daemon-reload
sudo systemctl enable --now mahatma-assistant
sudo systemctl status mahatma-assistant
sudo journalctl -u mahatma-assistant -f
```

静态前端发布时，将新版本内容同步到站点目录即可；API 服务由 systemd 单独重启。数据库表升级在后端启动时自动执行。

### 3.7 发布前检查与备份

1. 访问正式域名，确认注册/登录成功。
2. 在「我的 Key」填写用户自己的模型 Key，完成一轮真实对话。
3. 上传一个知识库文档，检查解析、预览和检索。
4. 检查 SSE 是否能连续流式返回；确认 Nginx 没有缓存/缓冲 API 响应。
5. 查看 `journalctl -u mahatma-assistant`，确认没有数据库、上传目录或 MCP 错误。
6. 在正式环境限制注册、密码重置和账号策略（当前仓库没有内建邀请制或管理员后台）。

备份至少包括 MySQL 数据库和 `UPLOAD_DIR`：

```bash
mysqldump --single-transaction -h "$MYSQL_HOST" -u "$MYSQL_USER" -p "$MYSQL_DATABASE" > mahatma-assistant.sql
tar -czf mahatma-uploads.tar.gz /var/lib/mahatma-assistant/uploads
```

在备份机或隔离环境定期演练恢复。只备份数据库而漏掉上传原文件，会导致已入库文档记录还在、原始文件下载/预览缺失。

## 4. Electron 桌面开发运行

当前桌面开发命令：

```bash
npm install --prefix frontend
npm run dev:desktop
```

该命令会同时启动后端、Vite（`localhost:5173`）和 Electron。首次运行前仍需配置 `backend/.env` 与可访问的 MySQL。桌面 Agent 依赖这台机器运行后端，才能访问用户选择的本地项目目录。

## 5. Electron `.exe` / `.dmg` 打包说明

### 5.1 为什么当前不能直接打包

当前仓库没有以下生产打包条件：

- 没有 `electron-builder` / Electron Forge 依赖、构建配置、`dist:win` 或 `dist:mac` 脚本。
- `frontend/electron/main.cjs` 固定加载 `http://localhost:5173`，没有在发布模式加载 `frontend/dist/index.html` 的逻辑。
- Electron 主进程没有负责启动、监控和关闭本机后端；开发时是 `concurrently` 在外部启动后端。
- Agent 的本地目录工具需要本机后端。将后端留在云端会让 Agent 无法读写桌面用户所选的项目目录。
- 后端还会用 `npx` 拉起 MCP 示例服务；打包时需要明确 Node/npm 与 MCP 进程如何提供，不能假设目标机器已经安装 Node.js。

所以目前**没有一条可用的命令**能生成可分发的 Windows `.exe` 或 macOS `.dmg`。在 `package.json` 临时添加 `electron-builder` 命令并不能解决运行时后端、Node/MCP、用户配置文件和数据目录的问题。

### 5.2 正确的桌面发布结构

为了让安装包能完成本地 Agent 任务，桌面发布版至少需要：

1. **生产 Electron 窗口**：开发时加载 Vite URL，打包时加载打入安装包的前端静态文件。
2. **随应用运行的本机 API**：Electron 启动本机后端，等待 API 就绪后再打开工作区；退出时关闭后端与 MCP 子进程。
3. **固定的本机 API 地址与端口策略**：不能和其他应用抢占端口；前端只能访问本机服务。
4. **用户数据与配置目录**：`.env`、数据库连接配置、知识库原文件等放在 Electron 用户数据目录或用户选择的位置，不能写进只读的 `app.asar`。
5. **后端运行时与 MCP 打包策略**：明确随包提供 Node 运行时和依赖，或要求用户安装 Node.js；确认 `npx` 可启动 MCP，且首次启动的网络和下载失败有清晰提示。
6. **数据库部署策略**：Electron 当前后端使用 MySQL，桌面用户必须能连接到 MySQL。若要让普通用户不安装/配置 MySQL，需要另外设计托管数据库或把桌面存储改成嵌入式数据库，这属于额外开发，不能通过 Electron 打包自动解决。
7. **安装包元信息**：应用名称、图标、版本号、安装目录/卸载方式、目标架构、发布目录，以及必要的代码签名和更新策略。

完成这些准备后，再添加 Windows NSIS 安装包与 macOS DMG 目标，并提供平台脚本，例如：

```bash
# 在 Windows 构建机执行
npm run dist:win

# 在 macOS 构建机执行
npm run dist:mac
```

以上是建议的脚本名称，**当前仓库尚未定义这些脚本，暂时不能照抄执行**。建议分别在 Windows 和 macOS 原生构建机打包；macOS 正式对外分发还应配置 Apple Developer ID 签名与公证，否则用户可能看到系统安全拦截。Windows 对外分发也建议使用代码签名证书，减少 SmartScreen 未知发布者提示。

### 5.3 `.exe` 和 `.dmg` 的平台区别

- `.exe` 通常是 Windows 安装器（例如 NSIS），不是可移植的单文件程序；安装包里需要包含 Electron、前端资源和桌面版必需的本机组件。
- `.dmg` 是 macOS 磁盘映像安装载体，里面一般放签名后的 `.app`。应在 macOS 上生成，面向 Intel、Apple Silicon 或 Universal 目标时要明确构建架构。
- 两种安装包不是把同一个文件改扩展名即可；原生依赖、签名、权限弹窗和系统安装体验都不同。
- 目前 Agent 选择本地项目目录使用 Electron 原生目录选择器；开发版本已经有此能力，但生产包的后端联动仍需完成上节的桌面发布结构。

## 6. 推荐的实际上线顺序

1. 先按第 3 节部署 Web 版，用真实域名、HTTPS、生产 MySQL 和持久化上传目录验证普通聊天与知识库功能。
2. Web 版不显示 Agent，因此不要把 Web 版当作本机工程 Agent 客户端。
3. 若要向他人发布桌面 Agent，先完成第 5.2 节的本机后端、数据库和运行时设计，再配置 electron-builder 并分别产出 `.exe` / `.dmg`。
4. 桌面打包完成后，在**干净的 Windows/macOS 虚拟机或新账户**安装验证：不启动 Vite、不手动启动后端、不预装开发依赖，检查登录、会话隔离、项目选择、确认/完全访问权限、Agent 文件读写、知识库、数据库迁移和应用卸载行为。

## 7. 常见问题

### 网页能打开但登录/接口报错

检查 Nginx `/api/` 是否转发到正确后端端口、前端构建时是否设置 `VITE_API_BASE=/api`、后端 `.env` 中 MySQL 配置是否有效，并查看 `journalctl` 日志。

### 登录后刷新变成 404

前端是单页应用；Nginx 的 `location /` 需要配置 `try_files $uri $uri/ /index.html;`。

### SSE 一直等待或一次性返回

关闭 Nginx 对 `/api/` 的代理缓冲，设置较长 `proxy_read_timeout`，并检查 CDN/WAF 是否缓冲 `text/event-stream`。

### 上传文件返回 413

增加 Nginx `client_max_body_size`，并确认反向代理超时足够。不要通过开放后端公网端口绕过代理限制。

### Electron 打包后白屏

当前 Electron 入口仍加载开发地址 `localhost:5173`；按第 5 节实现生产静态资源加载和本机 API 启动后再打包。

### 桌面 Agent 找不到项目目录

桌面 Agent 工具运行在后端进程所在机器。云端后端看不到用户电脑上的绝对路径；必须由 Electron 在用户电脑启动本地后端，并把选择的目录交给本机 Agent。
