# OpenaiMCP-CNB

v0.1.1 · 开发预览 / development preview

面向 ChatGPT 的 CNB 远程 MCP 网关。单个无状态 Cloudflare Worker；Linux 计算与文件均在 CNB 工作区内完成。**不使用 Durable Objects、R2、D1、KV、Containers、Sandbox SDK 或 Secrets Store。**

## 功能与边界

- CNB 仓库、组织、额度、默认分支、分支、提交、文件与目录、Issue 列表与评论、PR 列表、详情、提交、评论与文件查询；写模式支持创建 Issue、PR 和发表评论；工作区列表、详情、启动、停止与删除。
- 可选 Python 工作区 Agent：Bash（包括 git clone、安装依赖、编译测试）、任务输出与取消、分块文件读取/写入、tmux 持久终端。
- Agent 只连接管理员配置的单个 CNB 工作区，不会自动根据任意 SN 发现或启动 Agent；无 SSH 实现。CNB 端口代理是否允许非交互 HTTP 访问需要实测。
- 工作区回收会丢失运行进程和部分文件。务必使用 Git 或 CNB 制品库保存重要成果。
- 这是单用户开发预览，不是多租户服务。没有在真实 CNB 账户、Cloudflare 免费计划或 ChatGPT 上做端到端测试。依赖尚未锁定；CI 应先通过。

## 部署

需要 Node.js 22+、Cloudflare CLI (cf) 和 CNB 个人访问令牌。

1. npm install
2. npm run check && npm test
3. cp .dev.vars.example .dev.vars （填写本地开发参数，禁止提交）
4. npm run dev（固定 http://127.0.0.1:8787；直接执行 cf dev 会落在 Vite 默认的 5173，与 MCP_RESOURCE 不一致时所有 /mcp 请求返回 400 Unexpected host）
5. 通过 Cloudflare Dashboard 为 Worker 配置环境变量及内置 secret bindings，然后 npm run deploy；也可先部署未配置的 Worker，再配置变量并重新部署。健康检查 /health 不需要认证。

Vite v2 要求在 cloudflare.config.ts 中声明运行时绑定，实际值在本地 .dev.vars 或 Cloudflare Worker 内置绑定中设置。未启用 Agent 时不提供有效 AGENT_URL/AGENT_TOKEN（若部署工具要求填写，可用非 URL 的禁用标记并保持 AGENT_TOKEN 为空）。开发模式的 MCP_DEV_TOKEN 不进入 production 构建。

不需要创建任何存储资源。Workers Secret 只是内置加密环境变量，不是额外服务；真实 CNB 访问令牌仍需私下提供。请勿放入源码、URL、工具参数或 ChatGPT 对话。

### ChatGPT OAuth 模式（必须先配置兼容的 OAuth 提供方）

设置 AUTH_MODE=oauth、MCP_RESOURCE（完整 HTTPS /mcp 地址）、OAUTH_ISSUER、OAUTH_JWKS_URL、OAUTH_SUBJECT（唯一允许的用户）、CNB_TOKEN（内置 secret）。

授权服务器需支持 Authorization Code + PKCE、ChatGPT 支持的客户端注册方式，并颁发 JWT access token（RS256 或 ES256），audience 为 MCP_RESOURCE，scope 包含 cnb.mcp，且包含 sub、iat、exp。Worker 发布 RFC 9728 protected resource metadata；不自建授权服务器、不接受 CNB PAT 作为 ChatGPT access token。外部 OAuth 提供方尚未配置或实测；没有它就不能进行 ChatGPT OAuth 登录。

在 ChatGPT Plugins 中添加自定义 MCP Server，填写 MCP_RESOURCE 并选择 OAuth。具体入口及写入权限取决于账户。

### 本地 / Inspector 测试

AUTH_MODE=dev，MCP_RESOURCE=http://127.0.0.1:8787/mcp（本地 loopback，必须与 npm run dev 的监听地址一致；禁止在公开域名使用 dev 模式），MCP_DEV_TOKEN 设为至少 32 字符随机 secret，客户端发送 Authorization: Bearer <token>。这是测试模式，**不等于 ChatGPT 支持静态 Bearer 配置**。不要将其用作公开生产端点。默认 ENABLE_WRITES=false；只有明确设为 true 才会注册写工具。

### CNB Linux Agent（可选）

在你信任的标准 CNB 工作区内安装 Python 3.10+、bash、coreutils、git、tmux；将 agent/workspace_agent.py 复制到工作区，启动：

```bash
# 用安全方式设置随机 AGENT_TOKEN（至少 32 字符），不要把值写入代码或 shell 历史。
export WORKSPACE_ROOT=/workspace
export AGENT_PORT=8765
python3 agent/workspace_agent.py
```

使用 WebIDE PORTS 映射 8765，获得 HTTPS cnb.run 地址。将该地址设置为 Worker 的 AGENT_URL，并通过内置 secret 配置同一 AGENT_TOKEN。保持默认非公开端口策略；若 CNB 代理不能接受机器鉴权，不要为绕过限制而公开未保护的端口。先调用 terminal_status 验证。

terminal_execute 返回 job_id；terminal_job_read 按 offset 读取合并的 stdout/stderr（每次最多 48 KiB），exit_code=null 表示仍在执行；单个任务日志最多 4 MiB（超出标记 output_truncated），任务 15 分钟超时，最多 32 个保留任务。agent 重启后 job ID 不再有效，tmux 在容器存活时可保持。文件传输使用 base64（128 KiB/块），暂不支持直接接收 ChatGPT 附件或生成下载 URL。所有路径相对于 /workspace，文件操作限制在该路径内；任意 shell 命令本身不受该路径限制。

## 安全说明

- 远程 Bash 等同于工作区用户权限，不要在含生产密钥的环境运行，不要用 root 启动 Agent，勿开放给他人。
- 使用最小权限 CNB token，绑定专用测试仓库，默认禁止写操作。退出工作区前提交/备份代码。
- Worker 不将授权令牌写入工具输出，不追踪跨域重定向，拒绝任意工具提供的网络地址。外部授权服务必须校验用户同意和重定向；日志不得记录凭据。
- Agent 使用固定 HTTPS URL + 独立高熵令牌。Worker 和 CNB 的边界不是新的沙箱；不要执行来自仓库内容的可疑指令。
- 不保证免费额度；真实运行前检查 Worker CPU、CNB 配额与平台限制。

## Tests

npm test / python -m unittest discover -s tests -p 'test_*.py' / npm run build

CI 还会通过 Vite 启动本地 Worker，验证未授权请求拒绝、MCP initialize、tools/list 以及只读模式。冒烟还会发起一次真实 CNB 调用（mock token 预期 401），确认运行时接受 `redirect: "error"`；该能力依赖 cloudflare.config.ts 的 `fetch_redirect_error` 标志，缺失时所有对外调用都会在参数校验阶段失败。

## References

- https://api.cnb.cool/swagger.json
- https://docs.cnb.cool/zh/develops/openapi.html
- https://docs.cnb.cool/zh/workspaces/business-preview.html
- https://developers.cloudflare.com/agents/model-context-protocol/apis/handler-api/
- https://developers.openai.com/plugins/build/auth
