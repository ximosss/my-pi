# My pi 进度与 TODO

> 本文件记录 `my-pi` 分支相对上游 pi-web 的改造结果。当前版本的计划开发已完成；保留的条目均为明确延后、非当前版本范围或后续可选增强。

状态说明：`✅ 完成` · `⏸ 延后/非当前版本范围`

## 总览

| 阶段                                    | 状态    | 说明                                                                                  |
| --------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| 第三方源码与依赖审计                    | ✅ 完成 | 未发现后门、投毒、隐蔽遥测或凭据外传                                                  |
| 本地控制面安全加固                      | ✅ 完成 | localhost、CSP、认证保护、私有文件权限及依赖修复                                      |
| 高风险操作审批守卫                      | ✅ 完成 | 主智能体和内置 subagent 均强制接入，危险操作 fail-closed                              |
| Projects + Recents v1                   | ✅ 完成 | Project 数据层、Session 归属、侧边栏、移动与安全 fork                                 |
| Project v1 试用与修整                   | ✅ 完成 | 已完成日常试用反馈收敛、Sandbox/approval 整合与 composer 修整                         |
| Handoff / Side / Goal / Subagent 工作流 | ✅ 完成 | Handoff、Side、Goal 与用户启动 Subagent 已实现并纳入回归测试                          |
| SSH connections                         | ✅ 完成 | 远端 Projects / Sessions、Agent、资源操作与 subagent 控制已接入统一 AppShell          |
| 可选 Sandbox                            | ✅ 完成 | Linux Bubblewrap 与 macOS Seatbelt 均已实机验证                                       |
| 定时任务 / Idea radar / 周报            | ✅ 完成 | 通用 Project 定时任务、每日/每周计划、多模型运行、历史与通知已实现                    |
| My pi 稳定版部署                        | ✅ 完成 | macOS launchd 与 Linux systemd 部署均已验证；Linux 已完成预构建、健康检查和可回滚切换 |

## 1. 安全基线

- [x] 审计 npm 包、GitHub `v0.9.1` 源码和 npm tarball。
- [x] 从源码及 lockfile 构建。
- [x] 升级 Next.js 并修复已知依赖漏洞；`npm audit` 为 0。
- [x] 保持默认监听 `127.0.0.1`。
- [x] 非回环地址且未配置密码时拒绝启动。
- [x] 添加 nonce CSP、安全响应头和登录限速。
- [x] 禁用 `/_next/image`、默认版本检查和 Next telemetry。
- [x] 将 `~/.pi/agent` 收紧为 `0700`，敏感文件收紧为 `0600`。
- [x] 实现宿主级 approval guard。
- [x] 工作区外访问、凭据访问、删除、破坏性 Git、提权、安装、权限修改和数据外传需要审批。
- [x] UI 缺失、异常、关闭或超时时默认拒绝。
- [x] 灾难级磁盘和根目录删除操作直接阻止。

关键提交：

```text
484ca8d4 security: harden the local control plane
985a530b security: require approval for high-risk agent actions
```

## 2. Projects + Recents v1

### 后端与数据

- [x] 私有 Project registry：`~/.pi/agent/pi-web/projects.json`。
- [x] UUID Project ID、原子写入、路径规范化和重复检测。
- [x] Project CRUD、重命名、固定和安全移除 API。
- [x] 使用隐藏 JSONL custom entry 持久化 Session Project membership。
- [x] 区分 Project Chat、显式 Recent Chat 和未迁移旧 Session。
- [x] Project membership 与 Session `cwd` 分离。
- [x] 新建、恢复、clone、fork 和 subagent 生命周期保留归属。
- [x] 添加 Project 时可收编匹配目录的历史 Chat。
- [x] 支持运行时 Session 和磁盘 Session。
- [x] 删除 Project 不删除目录或 Chat，相关 Chat 在 UI 中回落到 Recents。
- [x] Project 根目录加入允许访问范围。

### UI 与交互

- [x] Projects 与 Recents 两层侧边栏。
- [x] Project 展开、折叠、重命名、固定和移除。
- [x] Project 内新建 Chat；全局新建 Recent Chat。
- [x] 主会话与 subagent 状态聚合。
- [x] 使用符合 pi-web 风格的菜单和弹窗，不使用浏览器原生 prompt/confirm。
- [x] Chat 在兼容的 Project 与 Recents 之间移动。
- [x] cwd 不兼容时拒绝直接移动。
- [x] cwd 不兼容时支持 `Fork into project`，保留原 Chat 和当前历史。
- [x] 移动目标立即显示正确的选中状态。
- [x] 输入框上方显示当前 Project 名称，悬停可查看根目录。
- [x] 英文、简体中文和繁体中文文案。

关键提交：

```text
9d4ff0d1 feat: add persistent project membership layer
d0d798eb feat: add Projects and Recents sidebar
5a19e015 feat: polish project management UI
74760d5e feat: move chats between projects
b26bf3ad feat: fork chats into projects
466943bb fix: highlight the selected chat destination
2a66de64 feat: show active project above composer
```

### 后续可选增强（不阻塞当前版本）

- 修改 Project 根目录时验证或迁移已有 Chat。
- 多根目录 Project。
- 大量 Chat 的分段显示、按需加载或分组虚拟化。
- 更完整的移动端专项测试；当前版本不以移动端为目标。
- [x] Project `primaryRoot` 与受管 worktree 的 Sandbox 目录映射。
- Sandbox 任意 additional root 与外部 linked worktree；当前版本按设计 fail-closed，不自动暴露。

## 3. Chat 工作流

### `/handoff`

设计约束：Handoff 由用户触发并创建后继 Session，但源 Session 始终保留且可以继续发送消息；它不是关闭、归档或只读操作。

- [x] 确定 handoff 的 Session 关系和持久化元数据。
- [x] 生成适合新上下文继续工作的交接摘要，并允许用户预览和编辑。
- [x] 创建目标 Chat 并在后台自动继续工作；界面停留在源 Chat，源 Chat 保持可用。
- [x] 保留 Project、cwd、模型、thinking level、工具和必要资源设置。
- [x] 在后继 Chat 中显示交接卡片和来源 Chat 入口。
- [x] 覆盖运行中、空 Session、失败和取消路径，并增加真实浏览器 E2E。

### `/side`

设计约束：移植 Codex CLI `/side` / `/btw` 的临时 fork 语义；UI 参考 Codex Mac App 的右侧并排面板并遵守 pi-web 风格；当前阶段不实现移动端布局。

- [x] 定义 side chat 与主 Chat 的关系：临时独立 fork，以关系元数据关联来源，不出现在 Project/Recents 列表。
- [x] 从当前分支上下文创建旁路 Chat，不修改或替换主任务；支持 `/side [问题]` 和 `/btw [问题]`。
- [x] 在桌面端右侧并排面板中使用 side chat，并可返回主 Chat；关闭面板时中止并删除临时 fork。
- [x] 继承 Project/Recent membership、cwd/worktree、模型、thinking 和有效工具；移除 subagent 控制工具且不继承临时 approval grant。

### `/compact`（⏸ 非当前版本范围）

当前版本保留并使用 Pi 现有 compaction 能力，不实现 My pi 定制 compaction。命令参数扩展、取消 UI、结果可视化及更深入的关系元数据验证留作未来可选增强，不影响本版本完成状态。

### `/goal`

- [x] 设计 Goal 数据模型和 Session 持久化格式。
- [x] 支持创建、查看、更新、暂停、恢复、完成和清除 Goal。
- [x] 在 Chat UI 中显示当前 Goal。
- [x] 明确 handoff、fork、side 和 subagent 的 Goal 继承规则。

设计记录：`docs/adr/0005-session-goals.md`。Goal 属于单个 Session；活动 Goal 会作为隐藏上下文注入模型请求。fork、clone 和 handoff 复制为独立 Goal，side 清除继承 Goal，subagent 仅记录派发时的 `parentGoalId`，其显式委派任务仍是唯一目标。

### `/subagent`

- [x] 整理现有内置 subagent 基础设施，并增加 `/subagent [profile] [task]` 用户命令入口。
- [x] 增加启动面板、profile 选择、Agents 控制中心、运行状态和完整 Session 查看入口。
- [x] 完善 steer、resume、abort、排队取消、结果复制和失败恢复交互。
- [x] 复用现有 runtime，保持 approval guard 对所有 subagent 强制生效。

设计记录：`docs/adr/0006-subagent-command-ui.md`。用户启动与模型 `Agent` 工具复用同一个 controller、profile 解析、队列和资源隔离；side 与 subagent Session 均不能通过 UI 绕过控制工具边界。Agents 控制中心、主 Chat 摘要卡片和完整子 Session 页面均提供与状态匹配的操作。

## 4. SSH connections

设计记录：`docs/adr/0008-ssh-remote-my-pi-connections.md`。远端运行完整 My pi backend，Mac 通过仅绑定回环地址的 OpenSSH tunnel 访问；Project 文件、Session、模型凭据、工具、Approval 和 Sandbox 均留在远端。

- [x] 设计并实现私有 SSH connection registry（`0600`）。
- [x] 支持添加、编辑、测试、连接、断开、重连和移除连接。
- [x] 不在浏览器或日志中暴露私钥内容和凭据；复用 SSH config、SSH Agent 和可选 identity file。
- [x] 使用 `BatchMode=yes` 与 `StrictHostKeyChecking=yes`，默认拒绝未知或变化的 host key。
- [x] 增加版本化 remote handshake，并为尚无 handshake 的旧 My pi 提供受限 capability probe。
- [x] 增加连接状态、错误、断线、重连、SSH Host 选择及远端 Project 注册 UI。
- [x] Connection 不自动导入内容；只有显式关联的远端 Project 写入本地 `remote-projects.json` 并显示在主侧边栏，不能单独关联 Session。
- [x] 将显式关联 Project 的远端 Sessions 以 connection-qualified ID 合并到主侧边栏，不导入远端 Recents。
- [x] 在主 AppShell 中创建、恢复和使用远端 Chat；Session API、Agent command、SSE、Explorer、Git/worktree 与 Terminal 按 Session origin 经 allowlist proxy 路由。
- [x] Session URL 或 `sessionId` 驱动的 Sandbox、Handoff、Side、Goal 与 approval 交互按远端 origin 代理。
- [x] 修正 `/api/subagents/...` 控制请求：profile/launch 按 parent Session origin 路由，child 状态、steer、abort 与 resume 按 connection-qualified Session ID 路由，请求 JSON 在 relay 边界去除 origin qualifier。
- [x] 明确全局 Settings 的 origin 语义：Models/Auth/Plugins/Skills 属于当前 My pi 控制面；远端资源通过远端 Session/Project API 使用，不隐式改写远端全局设置。

后续可选增强（不阻塞当前版本）：

- 扩展跨 origin Project 管理及“尚未创建 Session”的远端 worktree composer。
- 增加 SSH 中断、host key 变化、运行中重连和多服务器 ID 冲突的专项浏览器 E2E。
- 继续完善 Connections 窄窗口视觉验收、首次 host key onboarding、错误分类与指数退避；安全边界继续保持 fail-closed。

## 5. 可选 Sandbox

- [x] Linux 使用 Bubblewrap，macOS 使用 Seatbelt；不支持 Windows。
- [x] 新注册及无历史设置的本地 Project 在 backend 可用时默认 workspace-write/network-off；不支持的平台安全回退为关闭，用户可按 Project 配置并允许 Chat override。
- [x] 实现关闭、只读、工作区可写及布尔网络策略。
- [x] 与 Project `primaryRoot`、受管 worktree 和 fail-closed 路径检查整合。
- [x] 与 Explorer、upload、terminal、Git、subagent 和 approval guard 整合。
- [x] Sandbox 拒绝优先于 approval，approval 不能扩大 Sandbox 权限。
- [x] policy 变更会重建 wrapper、关闭相关 terminal 并清理临时 backend 资源。
- [x] Linux Bubblewrap shell、Terminal、Git/worktree 与 Explorer 路径已实机验证。
- [x] 在真实 macOS 上验证 Seatbelt：只读/写入、network off、Terminal PTY、Git/worktree、Unicode/引号路径与 cleanup。

资源配额、容器 backend、自定义挂载、任意 additional root 和恶意第三方 extension 隔离不属于当前版本范围。Package/plugin/skill 管理是用户主动 control-plane 操作，不受单个 Chat Sandbox 管辖。

## 6. Idea radar 与定时任务

- [x] 实现版本化任务 registry、原子持久化和有界执行历史。
- [x] 以可配置 Project prompt、模型目标和历史上下文支持 Idea radar 工作流。
- [x] 支持每日与每周计划，可配置每周日报等任务。
- [x] 支持创建、编辑、启用、暂停、删除和立即运行。
- [x] 支持同一 occurrence 多模型 fan-out、幂等 claim、运行状态、结果 Session、历史输出和失败提示。
- [x] 支持完成通知；无浏览器 SSE 客户端时仍由服务端触发通知。
- [x] 定时任务复用 Project membership、模型/Thinking、工具预设、Sandbox 和 approval 边界。

## 7. 发布与运维

- [x] 在独立目录使用生产构建，通过 launchd 常驻并仅监听 `127.0.0.1:30141`。
- [x] 安装 Safari Web App；关闭窗口后服务继续运行，登录后由 launchd 自动恢复。
- [x] 默认端口实例已切换为 My pi 生产服务，并完成 HTTP、launchd 与构建产物检查。
- [x] 远端 Linux 主机已部署同一版本的生产服务（systemd user service，仅监听 `127.0.0.1:30141`），并通过 SSH tunnel 验证 handshake、Projects/Sessions、Bubblewrap 与 Codex usage。
- [x] 为远端 systemd 服务配置权限为 `0600` 的专用 proxy environment file；当前为 shell 代理变量快照。
- [x] 稳定版部署前再次执行依赖审计和完整回归（`npm audit` 0；1158 passed；TypeScript、ESLint、production E2E passed）。
- [x] Linux 使用独立预构建 release、systemd 独立部署任务、健康检查及失败自动回滚，避免运行时覆盖 `.next`。
- [x] 为 Project/Session 分页、分支、Handoff、Side、扩展 UI、设置短窗口及桌面/移动视口增加生产浏览器 E2E。
- [x] 保持生产服务仅监听 loopback；当前无需 `PI_WEB_PASSWORD`，远程访问使用私有 SSH tunnel。
- [x] 稳定版已切换到默认端口并完成真实配置、Sessions、Models、Sandbox 与 remote handshake 冒烟测试。

后续运维增强（不阻塞当前版本）：

- ⏸ 将当前 `patch-package` + `bin/sync-patched-pi-ai.mjs` 的 `pi-ai` 运行时补丁上游化；若短期无法上游发布，则改为发布受控 fork，并通过 npm alias/overrides 保证 `pi-coding-agent` 与应用只解析到同一份运行时，移除对固定 `node_modules` 嵌套路径的复制。
- `systemd linger` 当前保持关闭；如需要无人登录后随主机启动，再由管理员显式启用。
- proxy environment file 当前为权限 `0600` 的受控配置；代理变化后手动更新并重启服务。
- registry/Session membership 的独立备份恢复手册、README 功能导览和更多自动化 release 管理可继续完善。

## 当前验证基线

```text
完整测试：1158 passed
TypeScript：passed
ESLint：passed
生产构建：passed
生产模式 Playwright E2E：passed（1280px / 390px）
npm audit：0 vulnerabilities
Linux Bubblewrap capability/API smoke test：passed
macOS Seatbelt（macOS 15.6.1 arm64）实机验证：passed
Git working tree：clean（写入本文件前）
```

当前实例：

```text
http://127.0.0.1:30141
```

macOS 与远端 Linux 正式实例均部署当前 `my-pi` 稳定版本。Linux 实例由 enabled/active 的 systemd user service 管理，仅监听 `127.0.0.1:30141`，并保留上一生产部署目录用于快速回滚；`Linger=no` 是已知运维选择。macOS 实例继续由 launchd + Safari Web App 管理，使用同一 `my-pi` 发布流程。

## 不变原则

- 服务默认只监听 `127.0.0.1`。
- VS Code 端口转发保持 Private。
- 危险操作 fail-closed。
- Project 必须由用户显式添加。
- Project membership 与 Session `cwd` 分离。
- Recents 是正常、持久化且保留完整工具能力的 Chat。
- 第一版 Project 只开放一个 `primaryRoot`。
- 移除 Project 不删除目录或 Chat。
- 不以自动推断的 Git root 代替显式 Project。
