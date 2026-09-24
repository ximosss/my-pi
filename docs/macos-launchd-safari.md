# 将 My pi 安装为 macOS Dock 应用

本教程使用 **launchd + Safari Web App**，实现：

- My pi 作为独立窗口存在于 Dock
- 不依赖 Chrome，使用 macOS 内置 WebKit
- 登录 macOS 后自动启动后台服务
- 关闭窗口后服务继续运行
- 重启电脑后自动恢复
- 使用 Next.js 生产构建，而不是开发服务器
- 数据继续保存在 `~/.pi/agent`

要求 macOS Sonoma 14 或更新版本。

## 1. 架构

```text
Safari Web App
    │
    ▼
http://127.0.0.1:30141
    │
    ▼
launchd
    │
    ▼
Next.js production server
    │
    ▼
~/Library/Application Support/My pi/server
```

Safari Web App 负责独立窗口、Dock 图标和 WebKit 渲染。My pi 服务由 launchd 管理，因此关闭窗口不会终止正在运行的 Agent。

## 2. 准备环境

### 2.1 安装 Node.js

My pi 要求 Node.js 22.19.0 或更高版本。推荐使用 Homebrew：

```bash
brew install node
```

检查版本和路径：

```bash
node --version
npm --version
command -v node
```

Apple Silicon Homebrew 的 Node 通常位于 `/opt/homebrew/bin/node`；Intel Mac 通常位于 `/usr/local/bin/node`。

### 2.2 安装构建工具

`node-pty` 可能需要 Xcode Command Line Tools：

```bash
xcode-select --install
```

如果已经安装，macOS 会提示无需重复安装。

## 3. 创建稳定安装目录

不要让 launchd 直接使用日常开发 worktree。创建独立部署副本：

```bash
mkdir -p "$HOME/Library/Application Support/My pi"
```

部署目录为：

```text
~/Library/Application Support/My pi/server
```

### 3.1 从远程仓库克隆

如果 `my-pi` 已推送到远程：

```bash
git clone \
  --branch my-pi \
  YOUR_GIT_REPOSITORY_URL \
  "$HOME/Library/Application Support/My pi/server"
```

### 3.2 从本地仓库克隆

如果 `my-pi` 只存在于本机：

```bash
git clone \
  --branch my-pi \
  /path/to/pi-web \
  "$HOME/Library/Application Support/My pi/server"
```

例如：

```bash
git clone \
  --branch my-pi \
  "$HOME/Workspace/pi-web" \
  "$HOME/Library/Application Support/My pi/server"
```

检查分支：

```bash
cd "$HOME/Library/Application Support/My pi/server"
git branch --show-current
```

应输出 `my-pi`。

## 4. 安装并构建生产版本

```bash
cd "$HOME/Library/Application Support/My pi/server"
npm ci
npm run build
```

这里可以运行生产构建，因为这是独立部署目录，不是正在运行开发服务器的 checkout。

先手动测试：

```bash
npm run start
```

另开一个终端：

```bash
curl -I http://127.0.0.1:30141
```

正常情况下会返回 `HTTP/1.1 200 OK`。测试完成后按 `Ctrl+C` 停止服务。

## 5. 创建启动脚本

创建脚本和日志目录：

```bash
mkdir -p "$HOME/Library/Application Support/My pi/bin"
mkdir -p "$HOME/Library/Logs/My pi"
```

生成启动脚本：

```bash
APP_DIR="$HOME/Library/Application Support/My pi/server"
SCRIPT_DIR="$HOME/Library/Application Support/My pi/bin"
NODE_BIN="$(command -v node)"
RUNTIME_PATH="$PATH"

cat > "$SCRIPT_DIR/start-my-pi.sh" <<EOF
#!/bin/zsh
set -eu

export HOME="$HOME"
export USER="$USER"
export LOGNAME="$USER"
export NODE_ENV="production"
export NEXT_TELEMETRY_DISABLED="1"
export PATH="$RUNTIME_PATH:/usr/bin:/bin:/usr/sbin:/sbin"

APP_DIR="$APP_DIR"
NODE_BIN="$NODE_BIN"

cd "\$APP_DIR"

exec "\$NODE_BIN" \
  "\$APP_DIR/node_modules/next/dist/bin/next" \
  start \
  -H 127.0.0.1 \
  -p 30141
EOF

chmod 700 "$SCRIPT_DIR/start-my-pi.sh"
```

检查并手动测试：

```bash
cat "$SCRIPT_DIR/start-my-pi.sh"
"$HOME/Library/Application Support/My pi/bin/start-my-pi.sh"
```

另开终端：

```bash
curl -I http://127.0.0.1:30141
```

测试完成后按 `Ctrl+C`。

## 6. 创建 LaunchAgent

创建目录：

```bash
mkdir -p "$HOME/Library/LaunchAgents"
```

生成 `~/Library/LaunchAgents/com.mypi.web.plist`：

```bash
APP_DIR="$HOME/Library/Application Support/My pi/server"
START_SCRIPT="$HOME/Library/Application Support/My pi/bin/start-my-pi.sh"
STDOUT_LOG="$HOME/Library/Logs/My pi/stdout.log"
STDERR_LOG="$HOME/Library/Logs/My pi/stderr.log"

cat > "$HOME/Library/LaunchAgents/com.mypi.web.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.mypi.web</string>

  <key>ProgramArguments</key>
  <array>
    <string>$START_SCRIPT</string>
  </array>

  <key>WorkingDirectory</key>
  <string>$APP_DIR</string>

  <key>RunAtLoad</key>
  <true/>

  <key>KeepAlive</key>
  <true/>

  <key>ThrottleInterval</key>
  <integer>10</integer>

  <key>ProcessType</key>
  <string>Interactive</string>

  <key>StandardOutPath</key>
  <string>$STDOUT_LOG</string>

  <key>StandardErrorPath</key>
  <string>$STDERR_LOG</string>

  <key>Umask</key>
  <integer>63</integer>

  <key>ExitTimeOut</key>
  <integer>20</integer>

  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
EOF

chmod 600 "$HOME/Library/LaunchAgents/com.mypi.web.plist"
```

十进制 `63` 对应八进制 `077`，用于限制新文件权限。

## 7. 加载服务

检查 plist：

```bash
plutil -lint "$HOME/Library/LaunchAgents/com.mypi.web.plist"
```

应输出 `OK`。

卸载可能存在的旧服务：

```bash
launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist" \
  2>/dev/null || true
```

加载并启动：

```bash
launchctl bootstrap \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"

launchctl enable "gui/$(id -u)/com.mypi.web"
launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

检查状态：

```bash
launchctl print "gui/$(id -u)/com.mypi.web"
lsof -nP -iTCP:30141 -sTCP:LISTEN
curl -I http://127.0.0.1:30141
```

## 8. 查看日志

标准输出：

```bash
tail -f "$HOME/Library/Logs/My pi/stdout.log"
```

错误日志：

```bash
tail -f "$HOME/Library/Logs/My pi/stderr.log"
```

同时查看：

```bash
tail -f \
  "$HOME/Library/Logs/My pi/stdout.log" \
  "$HOME/Library/Logs/My pi/stderr.log"
```

清空日志时不要删除文件：

```bash
: > "$HOME/Library/Logs/My pi/stdout.log"
: > "$HOME/Library/Logs/My pi/stderr.log"
```

## 9. 添加到 Safari Dock

确保服务正在运行，然后在 Safari 打开：

```text
http://127.0.0.1:30141
```

选择：

```text
文件 → 添加到程序坞…
```

名称填写 `My pi`，然后点击“添加”。

项目已经提供以下 PWA 资源，Safari 应自动使用 My pi 图标：

```text
/manifest.webmanifest
/icons/icon-192.png
/icons/icon-512.png
/icons/apple-touch-icon.png
```

添加后：

- Launchpad 中会出现 My pi
- `~/Applications` 中会出现 Safari Web App
- 打开后是独立窗口
- 不显示 Safari 标签栏和地址栏
- 不需要安装 Chrome

如果 Dock 没有自动保留，启动 My pi 后右键 Dock 图标，选择：

```text
选项 → 在程序坞中保留
```

## 10. 登录时启动

后台服务已经由 launchd 在登录后自动启动。

如果还希望登录后自动显示窗口，可以在 Dock 中右键 My pi，选择：

```text
选项 → 登录时打开
```

通常建议后台服务自动启动、My pi 窗口手动打开，避免每次登录都弹出窗口。

## 11. 服务管理

### 重启

```bash
launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

### 停止并卸载

```bash
launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"
```

### 修改 plist 后重新加载

```bash
launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist" \
  2>/dev/null || true

launchctl bootstrap \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"

launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

### 查看进程

```bash
pgrep -af "next.*30141"
lsof -nP -iTCP:30141 -sTCP:LISTEN
```

## 12. 更新 My pi

先停止服务：

```bash
launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"
```

### 12.1 从远程仓库更新

```bash
cd "$HOME/Library/Application Support/My pi/server"
git fetch --all --prune
git checkout my-pi
git pull --ff-only
```

### 12.2 从本地仓库更新

```bash
cd "$HOME/Library/Application Support/My pi/server"
git fetch "$HOME/Workspace/pi-web" my-pi
git checkout my-pi
git merge --ff-only FETCH_HEAD
```

重新安装和构建：

```bash
npm ci
npm run build
```

重新加载服务：

```bash
launchctl bootstrap \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"

launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

验证：

```bash
curl -I http://127.0.0.1:30141
```

Safari Web App 不需要重新安装，地址和网站数据保持不变。

## 13. 可选更新脚本

创建更新脚本：

```bash
cat > "$HOME/Library/Application Support/My pi/bin/update-my-pi.sh" <<'EOF'
#!/bin/zsh
set -euo pipefail

LABEL="com.mypi.web"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
APP_DIR="$HOME/Library/Application Support/My pi/server"
DOMAIN="gui/$(id -u)"

echo "Stopping My pi..."
launchctl bootout "$DOMAIN" "$PLIST" 2>/dev/null || true

cd "$APP_DIR"

echo "Updating source..."
git fetch --all --prune
git checkout my-pi
git pull --ff-only

echo "Installing dependencies..."
npm ci

echo "Building..."
npm run build

echo "Starting My pi..."
launchctl bootstrap "$DOMAIN" "$PLIST"
launchctl kickstart -k "$DOMAIN/$LABEL"

echo "Waiting for My pi..."
for _ in {1..60}; do
  if curl -fsS http://127.0.0.1:30141/ >/dev/null 2>&1; then
    echo "My pi is ready: http://127.0.0.1:30141"
    exit 0
  fi
  sleep 1
done

echo "My pi failed to become ready." >&2
tail -n 50 "$HOME/Library/Logs/My pi/stderr.log" >&2 || true
exit 1
EOF

chmod 700 "$HOME/Library/Application Support/My pi/bin/update-my-pi.sh"
```

运行：

```bash
"$HOME/Library/Application Support/My pi/bin/update-my-pi.sh"
```

如果部署副本从本地仓库更新，请将脚本中的远程更新命令替换为：

```bash
git fetch "$HOME/Workspace/pi-web" my-pi
git checkout my-pi
git merge --ff-only FETCH_HEAD
```

## 14. 安全注意事项

### 14.1 只监听回环地址

保持：

```text
127.0.0.1:30141
```

不要为了 Safari Web App 改成 `0.0.0.0`。Safari Dock App 可以直接访问 localhost。

### 14.2 不要常驻开发服务器

不要让 launchd 执行 `npm run dev`。应使用：

```bash
npm run build
npm run start
```

### 14.3 launchd 不继承终端环境

LaunchAgent 不会自动读取 `~/.zshrc` 或 `~/.zprofile`。启动脚本已经显式记录安装时的 `PATH`、Node 路径和 `HOME`。如果以后移动或升级 Node，请重新生成启动脚本。

### 14.4 不要把 Provider 密钥写进 plist

优先通过 My pi 登录界面存储 Provider 凭据。不要将 API key 直接写入 plist，以免通过备份、进程环境或日志泄露。

### 14.5 关闭窗口不会停止后台服务

关闭 My pi 窗口后：

- 后台服务仍运行
- Agent 任务可能继续运行
- Terminal 可能继续存在
- launchd 会维持服务

要真正停止服务，执行：

```bash
launchctl bootout \
  "gui/$(id -u)" \
  "$HOME/Library/LaunchAgents/com.mypi.web.plist"
```

## 15. 常见问题

### 端口被占用

```bash
lsof -nP -iTCP:30141 -sTCP:LISTEN
```

停止旧开发服务器后重启：

```bash
launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

### 服务不停重启

```bash
tail -100 "$HOME/Library/Logs/My pi/stderr.log"
```

常见原因：

- 30141 已被占用
- Node 路径失效
- 尚未运行 `npm run build`
- `node_modules` 不完整
- `node-pty` 架构不匹配

### Safari 显示无法连接

```bash
curl -I http://127.0.0.1:30141
launchctl print "gui/$(id -u)/com.mypi.web"
```

如果服务刚登录启动，等待几秒后重新加载。

### 图标没有更新

删除旧 Safari Web App，清理 Safari 网站数据后重新添加，并确认以下地址可以访问：

```text
http://127.0.0.1:30141/icons/apple-touch-icon.png
http://127.0.0.1:30141/icons/icon-512.png
```

### Node 升级后无法启动

重新生成启动脚本，或者修改其中的 `NODE_BIN`，然后执行：

```bash
launchctl kickstart -k "gui/$(id -u)/com.mypi.web"
```

### Safari Web App 需要重新登录

Safari Web App 可能拥有独立的网站数据容器。如果启用了 `PI_WEB_PASSWORD`，第一次从 Dock 打开时可能需要重新登录。

## 16. 日常使用流程

1. 登录 macOS。
2. launchd 自动启动 My pi。
3. 点击 Dock 中的 My pi 图标。
4. 在独立 WebKit 窗口中使用。
5. 关闭窗口时，后台任务继续运行。
