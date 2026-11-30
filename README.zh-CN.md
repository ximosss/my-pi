# Pi Web

[English](./README.md) | [日本語](./README.ja.md) | [Русский](./README.ru.md)

[pi 编程智能体](https://github.com/earendil-works/pi)的本地浏览器界面。Pi Web 与 pi 共用本机配置和会话文件，可在浏览器中查找和继续对话、运行智能体、配置模型与资源，并查看项目文件。

中文微信群：请查看 [GitHub Discussions 帖子](https://github.com/agegr/pi-web/discussions/271)。

![Pi Web 展示包含结构化 Markdown、工具调用和项目导航的 pi 会话](https://raw.githubusercontent.com/agegr/pi-web/main/docs/screenshot2.png)

## 功能

- **会话工作区**：按项目查找、继续、重命名、导出和删除对话，并查看运行状态、上下文占用、花费和压缩信息。
- **两种分支方式**：**新会话**会从较早的消息创建独立会话文件；**从此处编辑**会在当前会话内创建分支。
- **项目文件工具**：浏览和上传文件、查看 Git Diff，并预览源码、Markdown、图片、音频、PDF 和 DOCX；文件变化后会自动刷新。
- **Git worktree**：从侧边栏切换 checkout，同时把同一仓库不同 worktree 的会话归在一起。
- **网页配置**：无需离开 Pi Web，即可管理 Provider 登录和 API Key、模型、模型测试、插件包及技能。
- **英文、简体中文和繁体中文界面**：Pi Web 首次打开时跟随浏览器语言，也可从顶部栏切换语言。

## 快速开始

Pi Web 要求 Node.js 22.19.0 或更高版本。先用 `node --version` 检查版本，然后运行：

```bash
npx @agegr/pi-web@latest
```

服务就绪后，命令行会尝试自动打开浏览器。如果没有打开，请访问 [http://127.0.0.1:30141](http://127.0.0.1:30141)。Pi Web 默认仅监听 `127.0.0.1`。

如果尚未配置模型 Provider，请打开**模型（Models）**面板登录或添加 API Key。

如需全局安装 `pi-web` 命令：

```bash
npm install -g @agegr/pi-web@latest
pi-web
```

更新前先用 `Ctrl+C` 停止正在运行的进程，再次执行同一条安装命令。卸载时运行 `npm uninstall -g @agegr/pi-web`。

## 配置

端口和主机名以命令行参数为准，优先于对应的环境变量。`--no-open` 与 `PI_WEB_NO_OPEN=1` 中任意一个都会关闭自动打开浏览器。运行 `pi-web --help`（或 `-h`）可打印启动选项并以退出码 0 结束，不会启动服务；未知参数会报错并以退出码 1 结束。

| 参数或环境变量                                        | 用途                                                            | 默认值      |
| ----------------------------------------------------- | --------------------------------------------------------------- | ----------- |
| `--help`、`-h`                                        | 打印启动选项并退出                                              | —           |
| `--port <端口>`、`-p <端口>` 或 `PORT`                | 服务端口                                                        | `30141`     |
| `--hostname <主机>`、`-H <主机>` 或 `PI_WEB_HOSTNAME` | 监听主机名                                                      | `127.0.0.1` |
| `--no-open` 或 `PI_WEB_NO_OPEN=1`                     | 不自动打开浏览器                                                | 自动打开    |
| `PI_WEB_VERSION_CHECK=1`                              | 启用 Pi Web 更新检查                                            | 默认关闭    |
| `PI_WEB_SKIP_VERSION_CHECK=1`                         | 兼容旧配置：强制关闭更新检查                                    | 未设置      |
| `PI_WEB_ALLOWED_HOSTS`                                | 额外允许的代理或自定义主机名，多个值用逗号分隔，必须精确匹配    | 未设置      |
| `PI_WEB_PASSWORD`                                     | 启用浏览器密码登录；API 客户端可使用用户名为 `pi` 的 Basic Auth | 不启用认证  |

例如：

```bash
pi-web --help
pi-web -p 8080 -H 0.0.0.0 --no-open
```

### 远程访问

建议始终监听回环地址，并通过 Private 模式的 SSH 或 VS Code 端口转发访问；不要把 VS Code 转发端口设为 Public。监听非回环地址会暴露一个可执行高权限操作的智能体，并且未配置密码时程序将拒绝启动。在可信局域网中使用时，请设置足够长的随机密码：

```bash
PI_WEB_PASSWORD='足够长的随机密码' pi-web --hostname 0.0.0.0
```

密码认证不会加密连接。不要通过明文 HTTP 将 Pi Web 暴露到互联网；远程访问应使用可信反向代理提供 HTTPS，或通过可信 VPN。如果反向代理传递外部主机名，请把该名称精确加入 `PI_WEB_ALLOWED_HOSTS`。这个白名单不会改变 Pi Web 的监听地址。

### 高风险操作审批

My pi 内置宿主级智能体工具调用审批守卫。工作区内的普通读取和编辑会静默执行；读取工作区外文件、访问凭据文件、破坏性 Shell 命令、提权、向外传输数据以及写入工作区外路径时，必须在浏览器中明确选择。你可以仅批准一次、在本会话中批准完全相同的操作，或拒绝。UI 不可用、超时或关闭时默认拒绝；破坏磁盘或递归删除根目录/家目录等灾难级命令会直接阻断，不能通过弹窗放行。

审批只绑定到完全相同的工具调用，不会跨会话持久化。它可以降低误操作风险，但不等同于沙箱；获批命令仍拥有服务器当前用户的权限。

### 可选 Sandbox

Sandbox 默认关闭。打开项目的 `…` 菜单并选择 **Sandbox…** 可配置只读或工作区可写策略，并按需允许网络访问；单个会话也可以继承项目策略或设置更严格的覆盖策略。Linux 使用 Bubblewrap (`bwrap`)，macOS 使用系统 `/usr/bin/sandbox-exec`，启用后若后端不可用会按 fail-closed 拒绝执行。详细设计见 [ADR 0007](./docs/adr/0007-project-and-chat-sandbox.md)。

### HTTP 代理

服务端的模型和 API 请求会读取标准的 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY` 环境变量。

macOS 或 Linux：

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @agegr/pi-web@latest
```

Windows PowerShell：

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @agegr/pi-web@latest
```

## 注意事项

- **智能体数据**：Pi Web 默认读取 `~/.pi/agent` 下的 pi 数据，包括 `sessions/<编码后的工作目录>/<时间戳>_<uuid>.jsonl` 中的会话文件。可通过 `PI_CODING_AGENT_DIR` 指定其他 pi agent 目录。
- **文件系统访问**：Pi Web 必须能读取智能体数据目录及会话记录中的工作目录。与现有 pi 会话共用数据时，请让 Pi Web 运行在与 pi 相同的文件系统环境中。
- **共享配置**：模型面板使用 pi 的模型、设置和凭据存储，因此两种界面都能看到相关更改。
- **文件访问边界**：文件浏览器仅能访问在 Pi Web 中选择过的工作目录，以及它已识别的项目或会话根目录；它不是通用的文件系统浏览器。
- **Git worktree**：切换器何时显示、如何创建 worktree，以及删除会产生什么影响，见 [Pi Web 里的 Worktree](./docs/worktrees.zh-CN.md)。
- **SSH Connections**：通过 SSH 私有隧道使用远端 My pi、Project 和 Session，见 [通过 SSH 使用远端 My pi](./docs/connections.zh-CN.md)。

## 开发

```bash
npm run setup
npm run dev
```

开发服务器运行在 [http://127.0.0.1:30141](http://127.0.0.1:30141)（多 worktree 并行开发时可用 `PORT=30142 npm run dev`）。统一检查与测试入口：

```bash
npm run check         # 环境校验 + 格式检查 + ESLint + 类型检查 + 单元测试
npm run format        # 使用 Prettier 格式化变更文件
npm run lint          # ESLint
npm run typecheck     # TypeScript 类型检查（tsc --noEmit）
npm test              # 单元测试
npm run test:e2e      # Playwright 浏览器回归测试
```

按“一个分支对应一个 worktree”进行分支管理：`npm run wt:new -- <branch>`、`npm run wt:list`、`npm run wt:rm -- <branch>`、`npm run wt:doctor`。仓库同时提供 `Makefile` 快捷入口（`make setup`、`make dev`、`make check`、`make test`、`make help`）。

日常开发时不要运行 `next build` 或 `npm run build`。它们会写入 `.next/`，可能干扰开发服务器；仅在发布流程中执行构建。

项目知识库索引：[docs/README.md](./docs/README.md)（包含全部 ADR、[国际化](./docs/i18n.md)和[发布流程](./docs/release.md)）。

## 仓库结构

```text
app/             Next.js 界面和 API 路由
components/      React 界面组件
hooks/           客户端状态和交互 hooks
lib/             会话、智能体、模型、文件、Git 和安全逻辑
public/          静态资源和 PWA 文件
bin/             npm CLI 入口及启动参数解析
scripts/         安装初始化、格式化、开发/构建守卫与 worktree CLI
.githooks/       版本化 Git Hooks（由 `npm run setup` 自动启用）
e2e/             Playwright 回归与冒烟脚本
docs/            项目知识库索引、ADR 与专题文档
```

架构说明、统一命令与关键设计约定见 [AGENTS.md](./AGENTS.md)。

## 许可证

[MIT](./LICENSE)
