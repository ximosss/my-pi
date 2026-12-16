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

- **历史对话有序收纳，零格式锁定。** 借鉴 Codex App 的 **Projects + Recents**、会话内树状分支、Fork 与 Git Worktree 聚合，底层由可重建 SQLite WAL 索引（`node:sqlite`）加速，100% 兼容 `~/.pi/agent` `.jsonl`。
- **宿主与操作系统级安全护栏。** 灾难级删除硬拦截、高危操作 fail-closed 审批，以及可选 OS 沙箱（macOS Seatbelt / Linux Bubblewrap），方便把小模型限制在 `workspace-write`。
- **一等公民的 Context 控制。** 旁路对话（`/side`）、后台交接（`/handoff`）、持久化目标（`/goal`）、独立 Sub-agent（`/subagent`）以及 Global / Project / Session 三级工具与 Skills 开关。
- **清晰分层的本地工作台。** 严格 11 层下三角架构门禁（`npm run arch:check`）、单一内核容器、项目级定时任务、文件/Diff/终端工作台以及严格 OpenSSH 隧道多主机联邦。

## 快速开始

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/preview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/preview-light.png" />
    <img src="./assets/preview-light.png" width="100%" alt="my-pi 工作台界面预览" />
  </picture>
</p>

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

**Contributors**

- **ximosss**（[@ximosss](https://github.com/ximosss)）— 设计、工作流架构与核心开发
- **Antigravity** — AI 结对工程、架构重构、测试与安全审计

**致谢与许可证**

基于 [agegr/pi-web](https://github.com/agegr/pi-web)（MIT License）重构与拓展，底层构建于 [pi coding agent](https://github.com/earendil-works/pi)。基于 [MIT License](./LICENSE) 开源。
