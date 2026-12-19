<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-inverse.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/logo.svg" />
    <img src="./assets/logo.svg" width="96" height="96" alt="my-pi logo" />
  </picture>
</p>

<h1 align="center">my-pi</h1>

<p align="center">
  <strong>Yes, another agent harness — 为 pi 打造的开源透明本地控制面。</strong>
</p>

<p align="center">
  <a href="https://github.com/ximosss/my-pi/releases"><img src="https://img.shields.io/github/v/release/ximosss/my-pi?color=0f766e" alt="Release" /></a>
  <img src="https://img.shields.io/badge/node-22.19%2B-339933" alt="Node 22.19+" />
  <img src="https://img.shields.io/badge/next.js-16-000000" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/pi--sdk-1.10-2563eb" alt="Pi SDK 1.10" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License: MIT" /></a>
</p>

<p align="center">
  <a href="#设计思路与实机演示">设计思路与演示</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#架构与验证">架构</a> ·
  <a href="#目录结构">目录结构</a> ·
  <a href="./docs/README.md">文档索引</a> ·
  <a href="./README.md">English</a>
</p>

---

> 建议先看看 [pi-web](https://github.com/agegr/pi-web)。`pi-web` 是 [pi](https://github.com/earendil-works/pi) 的 Web UI，非常薄的一层；平时只用 `pi` CLI 的话，`pi-web` 已经够了。`my-pi` 加入了非常多我觉得有必要的基础设施。

`my-pi` 是在 `pi-web` 基础上的重构和拓展。参考 Codex App 和 Claude Code 融入日常工作流，同时保留 `pi` 最大的优势——**开源透明、细节可控、易于二次开发**，而不是把逻辑塞进黑盒。

## 设计思路与实机演示

相比作为 `pi` CLI 薄前端的 `pi-web`，`my-pi` 围绕日常 Agent 工程实践中的四条核心动机重构演进——以下全部使用真实本地仓库与真实会话录制：

### 1. 历史对话有序收纳，零格式锁定

告别扁平时间线列表，借鉴 Codex App 实现 **Projects + Recents** 分层，自动聚合同一仓库下的 **Git Worktrees 与分支**（如 30 个分支与 13 个 worktree 统一收口），配合可重建 **SQLite WAL 索引（`⌘K` 秒搜）** 与会话内 **树状分支切换**，底层 100% 兼容 `~/.pi/agent` `.jsonl` 原始记录。

<p align="center">
  <img src="./assets/demo-01-structured-history.gif" width="100%" alt="my-pi 历史对话组织：Projects + Recents、Git Worktree 聚合、SQLite WAL 秒搜、会话内树状分支与 .jsonl 透明兼容" />
</p>

### 2. 宿主与操作系统级安全护栏

把安全边界放在宿主层与操作系统层，而不是只靠提示词约束：提供 fail-closed **宿主审批守卫**，并与可选 **OS 沙箱**（Linux Bubblewrap / macOS Seatbelt）做硬交集——支持 Project 默认策略与单会话覆盖（`off` / `read-only` / `workspace-write`，方便给小模型收紧写权限并保护 `.git/hooks`、`.git/config`、`.pi`、`.mcp.json`），同时插件工具默认 **opt-in** 按需放开。

<p align="center">
  <img src="./assets/demo-02-guardrails-sandbox.gif" width="100%" alt="my-pi 宿主与 OS 沙箱护栏：fail-closed 审批、Bubblewrap 项目级 workspace-write 沙箱、单会话覆盖与插件工具 opt-in 策略" />
</p>

### 3. 一等公民的 Context 控制与开源透明检视

拒绝把提示词和工具开销藏进黑盒，`my-pi` 将上下文预算与多线协作做成一等原语：右侧临时**旁路对话（`/side`）**、后台交接（`/handoff`）、持久化目标（`/goal`）、独立上下文与只读工具白名单的 **Profile 隔离 Sub-agent（`/subagent`）**，并可随时透明检视**工具 schema 的 Token 开销**（支持原地开关直至 0 工具）以及**实际生效的 System Prompt**。

<p align="center">
  <img src="./assets/demo-03-context-control.gif" width="100%" alt="my-pi Context 控制与透明检视：斜杠命令面板、/side 旁路对话、隔离 Sub-agent 检视、工具 Token 预算与实时 System Prompt" />
</p>

### 4. 清晰分层的本地工作台与控制面

不止于聊天窗口，而是完整的日常工程工作台：白名单**文件浏览器**与内联 **Git Diff 视图**、工作区隔离的 **PTY 终端（`Ctrl+J`）**、不改写 `SKILL.md` 的**分级 Skills 开关**、跨运行时共享的 Markdown **Sub-agent Profile**、支持多模型并行扇出的**项目定时任务**，以及严格回环 **OpenSSH 隧道多主机联邦**——底层由 11 层下三角架构门禁（`npm run arch:check`）守护。

<p align="center">
  <img src="./assets/demo-04-workbench-control-plane.gif" width="100%" alt="my-pi 分层本地工作台：文件浏览器、内联 Git Diff、工作区 PTY 终端、分级 Skills、Sub-agent Profile、定时任务与 SSH 多主机联邦" />
</p>

## 快速开始

需要 **Node.js `>= 22.19.0`**（见 [.node-version](./.node-version)）与本机 `~/.pi/agent` 配置：

```bash
# 1. 克隆仓库并同步依赖与 Git Hooks
git clone https://github.com/ximosss/my-pi.git && cd my-pi
npm run setup

# 2. 启动本地控制面（http://127.0.0.1:30141）
npm run dev
```

生产构建（`npm run build && npm run start`）以及在 macOS 上通过 `launchd` + Safari Web App 作为独立 Dock 应用常驻运行，见 [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md)。

## 核心能力

所有能力均直接构建在进程内 `pi` `AgentSession` 之上，配置与会话全部透明落盘在 `~/.pi/agent`：

**工作区、上下文与自动化**

| 维度              | 核心能力                                                                                                                | 入口与原语                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **组织历史对话**  | Projects + Recents 分层 · 跨项目移动与安全 `Fork into project` · 会话内树状分支 · Git Worktree 聚合 · SQLite WAL 读索引 | 侧边栏 · `BranchNavigator` · `~/.pi/agent/sessions/`         |
| **Context 控制**  | 旁路对话 · 可编辑交接摘要 · 隐藏持久化目标 · Profile 隔离 Sub-agent（后台运行 / steer / 中止 / 恢复）                   | `/side`、`/btw` · `/handoff` · `/goal` · `/subagent`         |
| **Prompt 与检视** | 扩展斜杠命令与 Prompt 模板 · 跨运行时共享 Markdown Profile · 实时查看生效 System Prompt、工具 schema 开销与 Token 占用  | `/` 命令面板 · `~/.pi/agent/agents/*.md` · `.pi/agents/*.md` |
| **定时任务**      | 每日/每周自动触发项目任务 · 多模型并行扇出 · 有界运行历史与完成通知                                                     | Project Schedules · `lib/scheduler/`                         |

**安全护栏、策略与工作台**

| 维度                   | 核心能力                                                                                                                                                                          | 入口与原语                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **安全护栏与沙箱**     | 根/Home/磁盘删除硬拦截 · 高危操作 fail-closed 宿主审批 · 可选 OS 沙箱（`off` / `read-only` / `workspace-write` + 网络开关），保护 `.git/hooks`、`.git/config`、`.pi`、`.mcp.json` | macOS Seatbelt · Linux Bubblewrap · [SECURITY.md](./SECURITY.md)              |
| **工具与 Skills 策略** | 内置与插件工具统一 Global / Project / Session 三级开关（插件默认 opt-in，含 0 工具原地生效不重启）· 全局/项目级 Skills 启用策略                                                   | `pi-web-tool-policy.json` · `pi-web-skill-policy.json`                        |
| **SSH 多主机联邦**     | 通过仅回环 OpenSSH 隧道（`BatchMode=yes`、`StrictHostKeyChecking=yes`）纳管远端 `my-pi`，文件、凭据与沙箱全部留在远端                                                             | 设置 → Connections · [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) |
| **本地工作台**         | 白名单文件浏览与上传 · Git Diff 视图 · 代码 / Markdown / 图片 / 音频 / PDF / DOCX 预览 · 工作区隔离 PTY 终端                                                                      | 右侧面板 · `Ctrl+J` 终端                                                      |

## 架构与验证

`my-pi` 将只读历史浏览与进程内 `AgentSession` 运行时解耦，并通过自动化脚本强制校验 11 个子系统的严格下三角依赖（`DP0` → `DP9`、零文件/子系统循环依赖、单一 `globalThis.__myPiKernel` 容器）：

```text
Browser (Zustand + SessionRunFsm + SSE)
  ├── GET  /api/sessions          ──▶ SQLite WAL 索引 + ~/.pi/agent/sessions/*.jsonl
  ├── POST /api/agent/[id]        ──▶ EffectiveSessionPolicy ──▶ 进程内 AgentSession
  └── GET  /api/agent/[id]/events ◀── 实时 SSE 流 + 空闲宽限窗口与状态对账
```

常用本地门禁命令：

```bash
npm run check          # 全量门禁：check:env + arch:check + format:check + lint + typecheck + unit tests
npm run arch:check     # 下三角分层架构、零循环与单一容器检查
npm run test:e2e       # Playwright 浏览器 E2E 回归
npm run test:terminal  # 工作区 PTY 终端 E2E 测试
```

## 目录结构

```text
app/         Next.js App Router 页面与 REST/SSE 路由（sessions、agent、sandbox、schedules、connections、files、terminal）
lib/         分层领域逻辑：pi-sdk/（防腐层）、kernel/、storage/（SQLite WAL）、policy/、runtime/、workflows/、federation/、sandbox/、client/
components/  React 工作台 UI（AppShell、SessionSidebar、ChatWindow、SettingsPanel、FileExplorer、FileViewer、TerminalPanel）
hooks/       客户端会话、流式传输、滚动、通知、外观与国际化 hooks
e2e/         Playwright 浏览器与工作区 PTY 终端回归套件
docs/        架构决策记录（ADR 0004–0010）与运维部署指南
```

## 延伸阅读

- [SECURITY.md](./SECURITY.md) · [docs/README.md](./docs/README.md) · [AGENTS.md](./AGENTS.md) · [docs/macos-launchd-safari.md](./docs/macos-launchd-safari.md) · [docs/connections.zh-CN.md](./docs/connections.zh-CN.md) · [MIT License](./LICENSE)
