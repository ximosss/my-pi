# My pi

[English](./README.md) | [日本語 (上游归档)](./README.ja.md) | [Русский (上游归档)](./README.ru.md) | [安全策略](./SECURITY.md)

**My pi** 是面向 [pi 编程智能体](https://github.com/earendil-works/pi) 的本地优先、单用户 Web 控制面。

> **Fork 说明**：My pi 基于 [agegr/pi-web](https://github.com/agegr/pi-web)（MIT 许可证）派生开发，并与 pi 共用本机配置与 `.jsonl` 会话文件（`~/.pi/agent`）。在上游 `pi-web` 基础上，My pi 增加了本地控制面安全加固、宿主级高风险操作审批、可选 OS 沙箱（Linux Bubblewrap / macOS Seatbelt）、显式 Projects & Recents 管理、`/side` · `/handoff` · `/goal` · `/subagent` 工作流、SSH 远端多主机联邦、定时任务、统一工具控制层，以及解耦内核/策略层与可重建 SQLite WAL 会话索引。

![My pi 展示包含结构化 Markdown、工具调用和项目导航的 pi 会话](./docs/screenshot2.png)

## 核心功能

- **Projects 与 Recents 工作区**：显式管理本地项目，将 Project 归属与会话 `cwd` 解耦，支持跨项目移动与安全 Fork；浏览、恢复、重命名、导出、删除对话并查看运行态、上下文占用、费用与压缩信息；底层采用可重建 SQLite WAL 读模型索引（基于 `node:sqlite`，不可用时自动降级为内存扫描）。
- **多工作流与分支能力**：
  - **新会话（Fork）**：从历史消息创建独立的 `.jsonl` 会话文件。
  - **从此处编辑（会话内分支）**：在同一会话树内切换与创建分支。
  - **旁路对话（`/side`、`/btw`）**：在右侧并排面板创建临时独立 Fork，不干扰主对话。
  - **会话交接（`/handoff`）**：生成可编辑交接摘要并在后台继续任务，源会话保持可用。
  - **会话目标（`/goal`）**：维护会话级目标上下文并定义清晰的继承规则。
  - **内置 Subagent（`/subagent`）**：启动、查看、引导（steer）、中止和恢复子智能体，并按 Profile 隔离资源。
- **统一工具控制层**：通过全局默认、项目覆盖和会话级选择统一管控内置工具与插件工具；插件工具默认 opt-in，避免 Schema 污染上下文，支持包括 0 工具在内的原地切换。
- **项目文件、Git Worktree 与终端**：在白名单工作区根内浏览与上传文件、查看 Git Diff、预览源码/Markdown/图片/音频/PDF/DOCX、在侧边栏切换 Git Worktree 并按仓库聚合会话，以及使用内置 PTY 终端。
- **SSH Connections（远端多主机联邦）**：通过仅绑定回环地址的 OpenSSH 隧道（`BatchMode=yes`、`StrictHostKeyChecking=yes`）连接远端 My pi，将显式关联的远端项目接入统一侧边栏；文件、会话、凭据、审批与沙箱均保留在远端。
- **定时任务**：支持每日/每周项目任务（含多模型并行运行）、有界执行历史与完成通知。
- **安全控制面**：默认仅监听 `127.0.0.1`、nonce CSP、登录限速、`0700`/`0600` 私有文件权限、宿主级高风险审批守卫与可选 fail-closed OS 沙箱。
- **Web 配置与多语言**：在界面内完成 Provider OAuth/API Key、模型管理与测试、插件包、技能作用域和 Subagent Profile 配置，支持英文、简体中文与繁体中文。

## 平台支持矩阵

| 能力                                | Linux                | macOS                  | Windows               |
| ----------------------------------- | -------------------- | ---------------------- | --------------------- |
| 核心 Web UI、会话、模型、插件、技能 | 支持                 | 支持                   | 支持                  |
| 内置工作区终端（`node-pty`）        | 支持                 | 支持                   | 支持                  |
| 高风险操作审批守卫                  | 支持                 | 支持                   | 支持                  |
| 可选 OS 沙箱                        | 支持（`bubblewrap`） | 支持（`sandbox-exec`） | 不支持（fail-closed） |
| SSH 远端连接                        | 支持（OpenSSH）      | 支持（OpenSSH）        | 需本地 OpenSSH CLI    |

运行环境要求：**Node.js `>= 22.19.0`**。

## 快速开始

### 从源码运行（推荐）

```bash
git clone https://github.com/ximosss/my-pi.git
cd my-pi
npm run setup
npm run dev
```

打开 [http://127.0.0.1:30141](http://127.0.0.1:30141)。My pi 默认仅监听 `127.0.0.1`。

本地生产模式启动：

```bash
npm run build
npm start
```

### CLI 入口

完成构建或安装包后，可通过 `my-pi` 或兼容别名 `pi-web` 启动（对应 `bin/pi-web.js`）：

```bash
my-pi --help
my-pi -p 30141 --no-open
```

如果尚未配置模型 Provider，请打开 **Settings → Models** 登录或添加 API Key。

## 配置项

端口和主机名以命令行参数优先于环境变量；`--no-open` 或 `PI_WEB_NO_OPEN=1` 任一生效时均不自动打开浏览器。

| 参数或环境变量                                        | 用途                                                                                                                 | 默认值                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `--help`、`-h`                                        | 打印启动参数并退出                                                                                                   | —                                  |
| `--port <端口>`、`-p <端口>` 或 `PORT`                | 服务端口                                                                                                             | `30141`                            |
| `--hostname <主机>`、`-H <主机>` 或 `PI_WEB_HOSTNAME` | 监听主机名                                                                                                           | `127.0.0.1`                        |
| `--no-open` 或 `PI_WEB_NO_OPEN=1`                     | 不自动打开浏览器                                                                                                     | 自动打开                           |
| `PI_CODING_AGENT_DIR`                                 | 指定 pi agent 数据目录                                                                                               | `~/.pi/agent`                      |
| `PI_WEB_PASSWORD`                                     | 启用浏览器密码登录；API 客户端可使用用户名为 `pi` 的 Basic Auth                                                      | 关闭                               |
| `PI_WEB_ALLOWED_HOSTS`                                | 额外允许的代理或自定义主机名（逗号分隔，精确匹配）                                                                   | 未设置                             |
| `PI_WEB_VERSION_CHECK=1`                              | 启用版本更新检查（默认关闭）                                                                                         | 关闭                               |
| `PI_WEB_SKIP_VERSION_CHECK=1`                         | 兼容旧变量：强制关闭更新检查                                                                                         | 未设置                             |
| `PI_WEB_LOCAL_FILE_ACTIONS=1`                         | 仅在同一桌面机启用 Finder/Explorer 定位；远端/端口转发服务切勿开启，见 [file-artifacts.md](./docs/file-artifacts.md) | 关闭                               |
| `PI_WEB_IDLE_TIMEOUT_MS`                              | 会话空闲超时毫秒数（上限 `2147483647`，`0` 表示禁用）                                                                | `600000`（10 分钟）                |
| `PI_WEB_SEARCH_MODE`                                  | OpenAI Codex 原生联网搜索模式：`disabled` / `cached` / `indexed` / `live`                                            | `cached`                           |
| `PI_WEB_PUSH_SUBJECT`                                 | 覆盖 Web Push VAPID subject URL/mailto                                                                               | `https://github.com/ximosss/my-pi` |

## 安全边界

My pi 定位为**单用户、本地优先控制面**，不适合直接作为多租户公网服务暴露。完整威胁模型与漏洞上报流程见 [SECURITY.md](./SECURITY.md)。

- **远程访问**：建议保持监听 `127.0.0.1`，通过私有 SSH 或 VS Code 端口转发访问（确保 VS Code 转发端口为 **Private**）。监听非回环地址时未配置 `PI_WEB_PASSWORD` 会拒绝启动；密码认证不加密流量，跨网访问需配合 HTTPS 反向代理或可信 VPN，并在 `PI_WEB_ALLOWED_HOSTS` 中列出外部主机名。
- **高风险操作审批**：工作区内普通读写静默放行；越界访问、读取凭据、破坏性命令、提权、外传等需在浏览器明确审批（无 UI 或超时默认拒绝，灾难级根目录/家目录/磁盘删除命令直接阻断）。
- **可选 Sandbox**：默认关闭，可在项目 `…` 菜单配置只读/工作区可写与网络策略，并允许单会话覆盖。Linux 使用 `bubblewrap`（`bwrap`），macOS 使用 `/usr/bin/sandbox-exec`，后端不可用时按 fail-closed 拒绝执行。
  > **注意**：Sandbox 保护内置工具与命令；第三方扩展运行在 My pi Node.js 进程内，不能保证完全隔离。
- **HTTP 代理**：服务端模型与 API 请求遵循标准 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。

## 架构与开发

My pi 采用由 `npm run arch:check` 自动强制守护的**严格下三角分层架构**（见 [ADR-0010](./docs/adr/0010-decoupled-kernel-and-policy-layer.md)）：

- **Layer 0（`lib/kernel/`、`lib/storage/`）**：单一 HMR 安全的 `MyPiKernel` 容器（类型化 `createStateSlot<T>`）、`KernelEventBus`、`runPolicyTransition` 事务协调器、`JsonRepository<T>`、`TranscriptMetaCodec<T>` 与可重建 SQLite WAL 会话索引。
- **Layer 1（`lib/policy/`）**：纯同步、无 IO 的 `computeEffectiveSessionPolicy()`，在会话创建前统一计算不可变策略快照。
- **Layer 2–3（`lib/runtime/`、`lib/rpc-manager.ts`、`lib/workflows/`）**：拆分后的 `SessionHostPool`、`ExtensionUiBridge`、`SessionExtensionPipeline`、声明式 `AgentCommand` / `CommandDispatcher`，以及经端口反转的 Workflow Hooks。
- **多主机联邦（`lib/federation/`）**：统一的 `ExecutionHost` 多态契约（`LocalExecutionHost` / `SshExecutionHost`）、故障隔离聚合与类型化 DTO 转换。
- **前端核心（`lib/client/`）**：与 React 解耦的 `SessionRunFsm`、`SessionTransportEngine`、`notice-reducer` 与 Zustand 活动会话 Store。

统一开发命令（同时提供 `Makefile` 快捷入口）：

```bash
npm run setup          # 同步依赖、启用 .githooks、校验 Node 版本
npm run dev            # 本地开发服务（127.0.0.1:30141；多 worktree 可用 PORT=30142）
npm run check          # 全量门禁：check:env + arch:check + format:check + lint + typecheck + 单测
npm run arch:check     # 架构分层、循环依赖与单例棘轮检查
npm run format         # 使用 Prettier 格式化变更文件
npm run lint           # ESLint 检查
npm run typecheck      # TypeScript 类型检查（tsc --noEmit）
npm test               # 单元测试
npm run test:e2e       # Playwright 浏览器回归测试
```

分支隔离推荐“一分支一 worktree”：`npm run wt:new -- <branch>`、`npm run wt:list`、`npm run wt:rm -- <branch>`、`npm run wt:doctor`。日常运行 `npm run dev` 期间请勿执行 `npm run build`。

完整文档索引见 [docs/README.md](./docs/README.md)（含 [ADR 0001–0010](./docs/adr/)、[SSH 远端连接](./docs/connections.zh-CN.md)、[Worktree 指南](./docs/worktrees.zh-CN.md)、[发布清单](./docs/release.md)），架构细节与开发陷阱见 [AGENTS.md](./AGENTS.md)。

## 仓库结构

```text
app/             Next.js 界面与 API 路由
components/      React UI 组件
hooks/           客户端状态与交互 hooks
lib/             分层领域逻辑（kernel/、policy/、storage/、runtime/、
                 workflows/、federation/、sandbox/、scheduler/、client/ 等）
public/          静态资源与 PWA 文件
bin/             CLI 入口、Node 版本守卫与数据目录权限加固
scripts/         初始化、arch:check、格式化、开发/构建守卫与 worktree CLI
.githooks/       版本化 Git Hooks（由 `npm run setup` 启用）
e2e/             Playwright 回归与冒烟脚本
docs/            知识库索引、ADR 与专题文档
```

## 上游致谢与许可证

My pi 基于 [agegr/pi-web](https://github.com/agegr/pi-web) 派生开发，并构建于 [pi 编程智能体](https://github.com/earendil-works/pi) 之上。

本项目采用 [MIT 许可证](./LICENSE)。
