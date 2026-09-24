# 通过 SSH 使用远端 My pi

Connections 让 Mac 上的 My pi 通过 SSH 私有隧道使用另一台机器上的 My pi。远端 Project 的文件、Session、Git、Terminal、模型凭据、Approval 和 Sandbox 均留在远端；Mac 只提供界面。

## 远端准备

远端需要运行兼容的 My pi 生产服务，并且只监听远端回环地址：

```text
127.0.0.1:30141
```

Linux 推荐使用 `systemd --user` 常驻。远端可以使用不同端口，但必须在 Connection 设置中填写相同端口。

当前 SSH 隧道本身就是远端服务的访问边界，因此远端 loopback My pi 暂不应配置 `PI_WEB_PASSWORD`。远端端口不能监听 `0.0.0.0`，也不需要在防火墙开放。

远端 Provider 凭据保存在远端的 `~/.pi/agent/auth.json`，不会复制到 Mac。

## SSH 准备

先确保 Mac 终端可以无交互连接：

```bash
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes blackwell-2 true
```

建议在 `~/.ssh/config` 中配置 Host、User、IdentityFile 和 Port，然后在 My pi 中直接填写 Host 别名。My pi 不保存 SSH 密码或私钥内容。

未知或变化的 host key 会被 OpenSSH 拒绝。请先在终端中核对并接受正确的 fingerprint；不要关闭 `StrictHostKeyChecking`。

## 添加 Connection

1. 打开 Settings → Connections。
2. 点击 `+`。
3. 填写显示名称和 SSH Host/config 别名。
4. 根据需要填写 User、SSH Port、Identity file 和远端 My pi Port。
5. 保存并点击 Connect。
6. 连接成功后可读取远端 Project 列表，也可以填写名称和绝对路径添加远端 Project。
7. 点击“打开远端 My pi”，在受 Mac My pi 管理的远端 AppShell 中使用远端 Projects 和 Chats。

连接进程由 Mac My pi 服务持有。关闭 Safari 窗口不会主动终止 SSH tunnel。SSH 中断后可以在 Connections 中重新连接；远端正在运行的 Agent 由远端 My pi 服务持有，不会因为 tunnel 中断而终止。

## 兼容性

新版远端通过 `/api/remote/handshake` 报告协议版本和 capabilities。尚未实现 handshake 的旧 My pi 会先通过 Sandbox capability API，再通过 Projects API 进行受限兼容探测。对于早于 Sandbox 功能的远端，Mac 会补全 `sandbox: off` 的兼容数据，但不能在该远端启用 Sandbox；明确报告了不兼容协议版本的远端会被拒绝。

如果 SSH config alias 自带其他 `LocalForward`，My pi 不会因这些端口已被占用而放弃自己的随机回环 tunnel；它仍会通过远端 API readiness probe 确认 My pi tunnel 确实可用。

## 当前阶段

当前实现提供：

- 私有 Connection registry
- SSH tunnel 生命周期
- 严格 host key 校验
- 自动连接、连接、断开和重连
- 远端能力握手
- 远端 Project 注册
- 完整远端 AppShell API 与 SSE 转发

下一阶段会把多个远端的 Projects 和 Sessions 直接合并进本地主侧边栏，而不是通过独立的远端 AppShell 页面切换。
