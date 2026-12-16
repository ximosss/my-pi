# my-pi

[English](./README.md) | [安全策略](./SECURITY.md) | [文档索引](./docs/README.md)

> Yes, another agent harness, but my own (really)

> 建议先看看 [pi-web](https://github.com/agegr/pi-web)。`pi-web` 是 [pi](https://github.com/earendil-works/pi) 的 Web UI，非常薄的一层；平时只用 `pi` CLI 的话，`pi-web` 已经够了。`my-pi` 加入了非常多我觉得有必要的基础设施。

`my-pi` 是在 `pi-web` 基础上的重构和拓展。我在使用一段时间 `pi-web` 之后，参考 Codex App 和 Claude Code，融入了自己的日常工作流，做出了比较大的更改。与原来的薄 UI 层相比，它更像一个现代化的本地 Agent 控制面。

对喜欢掌控 Agent 运行细节的人来说，`pi` 最大的好处是开源透明。Codex App 和 Claude Code 塞入的东西太多，也没有 `pi` 的透明度，二次开发并不容易。想要一个充分且简洁的 coding agent，`pi` 是最佳选择——然后为它适配一个趁手的 Web UI 即可。

## 核心设计

### 1. 组织历史对话

按照所属关系整理和收纳对话，借鉴 Codex App 的 **Projects + Recents** 方式实现：

- **Projects 与 Recents 分层**：显式注册本地/远端项目，将 Session 归属与 `cwd` 解耦；全局新建的临时会话落入 Recents，项目内会话按项目收纳。
- **跨项目迁移与分叉**：兼容目录可直接移动，不兼容目录支持安全的 `Fork into project`，保留原对话与完整历史。
- **树状分支与 Worktree 聚合**：支持会话内树状分支切换、独立 Fork 与 Git Worktree 聚合分组，底层由可重建的 SQLite WAL 索引（`node:sqlite`）加速检索，同时保持与 `pi` TUI 完全兼容的 `~/.pi/agent` `.jsonl` 格式。

### 2. 安全控制护栏

把安全边界放在宿主层和操作系统层，而不是只靠提示词约束：

- **最底层硬拦截与宿主审批**：对根目录 / Home / 磁盘等灾难级删除直接硬拦截；对工作区外访问、凭据读取、高危删除、破坏性 Git、提权、包安装和外传操作提供宿主级审批守卫，缺失 UI 或超时默认拒绝（fail-closed）。
- **可选 OS 沙箱（小模型限制 `workspace-write`）**：支持 Linux Bubblewrap 与 macOS Seatbelt，可按 Project 默认策略或单会话覆盖配置 `off` / `read-only` / `workspace-write` 与网络开关，方便给小模型或探索性任务收紧写边界，同时保护 `.git/hooks`、`.git/config`、`.pi`、`.mcp.json` 等关键路径。
- **本地控制面加固**：默认仅监听 `127.0.0.1:30141`，非回环监听强制要求 `PI_WEB_PASSWORD`，敏感数据目录与索引文件自动收紧为 `0700` / `0600`。详见 [SECURITY.md](./SECURITY.md)。

### 3. Context 控制

把上下文长度、工具开销与多线工作流做成一等公民：

- **旁路对话（`/side` / `/btw`）**：在右侧并排面板开一个临时独立 fork，随时追问细节而不污染主会话上下文，关闭即中止并清理。
- **上下文交接（`/handoff`）**：生成可预览和编辑的交接摘要，在后台启动干净的后继会话继续干活，原会话保留且可继续对话。
- **持久化目标（`/goal`）**：以隐藏元数据维护当前会话目标并动态注入上下文，不把目标管理污染进对话记录。
- **内置 Sub-agent（`/subagent`）**：支持自定义 profile（工具白名单、模型、thinking level、技能/扩展加载开关与独立上下文），支持后台运行、随时纠偏（steer）、中止与恢复。
- **统一工具控制层 & 作用域 Skills**：内置工具与插件工具统一按 Global / Project / Session 三级开关管理（插件 schema 默认 opt-in，会话内调整包括切到 0 工具均可原地生效不重启）；Skills 同样支持全局与项目级覆盖，避免无关 schema 与技能指令撑爆 context。

### 4. Prompt 管理

- **斜杠命令与 Prompt Templates**：复用并展示 `pi` 的扩展命令、Prompt 模板与 Skills（`/` 命令面板），支持快速检索与触发。
- **Sub-agent Profile 资产化**：全局（`~/.pi/agent/agents/*.md`）与项目级（`.pi/agents/*.md`）Markdown frontmatter 管理角色 prompt 与运行配置，与其他 `pi` 运行时无缝互通。
- **运行时透明检视**：随时查看当前会话实际生效的 System Prompt、有效工具定义与 schema 字符开销、Token/Context 占用与 Compaction 状态。

### 5. 定时任务

- **项目级定时任务（Scheduled Tasks）**：支持按每日/每周周期自动触发项目任务（如代码巡检、Idea Radar、周报汇总等）。
- **多模型运行与历史留存**：单条任务支持多模型并行执行、保留有界运行历史并推送完成通知。

### 其他工作台能力

- **SSH 远端多主机联邦**：通过 `BatchMode=yes` + `StrictHostKeyChecking=yes` 私有 SSH 隧道连接远端 `my-pi`，将远端项目无缝接入同一个侧边栏，文件、凭据与沙箱全部留在远端。详见 [docs/connections.zh-CN.md](./docs/connections.zh-CN.md)。
- **文件、Git Diff 与内嵌终端**：允许目录白名单内浏览/上传文件、查看 Git 变更、预览代码 / Markdown / 图片 / 音频 / PDF / DOCX，以及按工作区隔离的内嵌 PTY 终端（`Ctrl+J`）。

---

## 快速开始

### 环境要求

- Node.js `>= 22.19.0`（见 [.node-version](./.node-version)）
- 本机已配置 `pi`（共享 `~/.pi/agent` 配置、凭据与会话目录）

### 从源码运行

```bash
git clone https://github.com/ximosss/my-pi.git
cd my-pi
npm run setup
npm run dev
```

默认访问：`http://127.0.0.1:30141`（可用 `PORT=30142 npm run dev` 覆盖端口）。

### 生产构建与常驻部署

```bash
npm run build
npm run start
```

macOS 推荐使用 `launchd` + Safari Web App 将 `my-pi` 作为独立 Dock 应用常驻后台，详见 [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md)。

### 常用开发命令

```bash
npm run check          # 全量门禁：check:env + arch:check + format:check + lint + typecheck + test
npm run arch:check     # 分层架构、零循环与单一容器检查
npm test               # 单元测试
npm run test:e2e       # Playwright 浏览器 E2E 回归
npm run test:terminal  # 工作区终端 PTY E2E 测试
```

---

## 文档导航

完整目录见 [docs/README.md](./docs/README.md)：

- [SECURITY.md](./SECURITY.md) — 安全模型、边界与漏洞披露
- [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md) — macOS LaunchAgent + Safari Dock 应用部署指南
- [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) — SSH 远端多主机连接指南
- [docs/skill-scopes.md](./docs/skill-scopes.md) — Skills 作用域启用策略
- [docs/adr/](./docs/adr/) — `my-pi` 关键架构决策记录（ADR 0004–0010）
- [AGENTS.md](./AGENTS.md) — 开发约定、架构分层与常见陷阱

---

## Contributors

- **ximosss**（[@ximosss](https://github.com/ximosss)）— 设计、工作流与核心开发
- **Antigravity** — AI 结对工程、架构重构、测试与安全审计

## 致谢与许可证

`my-pi` 基于 [agegr/pi-web](https://github.com/agegr/pi-web)（MIT License）重构和拓展，底层构建于 [pi coding agent](https://github.com/earendil-works/pi)。

基于 [MIT License](./LICENSE) 开源。
