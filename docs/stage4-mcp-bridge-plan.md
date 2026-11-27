# Gemini for Chrome 阶段 4 设计规划：本地双向 MCP 桥接与免 Key Gemini CLI 宿主

> 遵循根目录 [AGENTS.md](../AGENTS.md) 规范，按已确认技术选型 **方案 2（`@modelcontextprotocol/sdk` + `ws`）+ 方案 C1（`gemini -p - -o stream-json` 流式与浏览器工具闭环）** 编写。本文档用于开工前方案对齐。

---

## 1. 总体架构与依赖边界

### 1.1 系统拓扑

```mermaid
flowchart TD
  CLI["外部客户端 (Gemini CLI / Antigravity / IDE)"] -->|Stdio MCP| MCP["gemini-chrome-mcp (MCP Server)"]
  MCP -->|"ws://127.0.0.1:39412"| HOST["本地宿主 host.js (ws + SDK Client)"]
  HOST -->|"spawn gemini -o stream-json"| GCLI["本机 Gemini CLI (免 Key)"]
  HOST -->|"stdio / streamable-http"| EXTMCP["外部 MCP Servers"]
  HOST <-->|"Chrome Native Messaging (stdio 帧)"| SW["扩展 Service Worker (nativeBridgeClient)"]
  SW -->|"工具调度 / 安全网关"| TOOLS["toolRegistry + securityGuard (23 工具)"]
  SW <-->|"chrome.runtime Port 流式通道"| SP["Sidepanel Agent (geminiCliProvider)"]
  SW -->|"未配对拉起确认"| PAIR["pairing.html 配对审批页"]
  OPT["Options (McpTab)"] <-->|"状态查询 / 测活 / 安装命令"| SW
```

### 1.2 依赖隔离边界

- **`packages/mcp-bridge`**：允许新增运行时依赖 `@modelcontextprotocol/sdk`（`^1.32.2`）与 `ws`（`^8.23.0`），开发依赖 `@types/ws`（`^8.18.2`），并配置 Vitest 进行单元测试与协议集成测试。
- **`packages/extension`**：严格保持 **零新增外部 SDK 运行时依赖**，继续基于原生 Chrome MV3 API 与 `fetch` 实现。
- **`packages/shared`**：仅扩展跨端共享类型契约（`bridge.ts` 与 `messages.ts`），不引入任何运行时依赖。

---

## 2. 协议帧、分片传输与安全配对设计

### 2.1 Native Messaging 帧协议与大载荷分片

- **标准帧格式**：Chrome Native Messaging 通过 `stdin`/`stdout` 收发消息，每帧由 **4 字节无符号 32 位小端整数（UInt32LE）长度前缀 + UTF-8 JSON 载荷** 组成。
- **单帧上限与自动分片（`BRIDGE_CHUNK`）**：
  - Chrome 限制宿主发往扩展的单条 Native Messaging 消息不得超过 `1 MiB`（`1048576` 字节）；高分辨率页面截屏（Base64 PNG）或大型无障碍树可能逼近或超出该上限。
  - 传输层统一设定 **单帧安全阈值 `700 KiB`**：当序列化 JSON 字节数超过阈值时，发送端按固定分片拆分为 `{ kind: 'bridge_chunk', chunkGroupId, index, total, payload }` 逐帧投递；接收端按 `chunkGroupId` 缓冲，集齐 `total` 片后拼接反序列化并派发上层处理器（附带超时垃圾回收）。

### 2.2 本地 WebSocket 桥安全边界

- **回环强制绑定**：仅监听 `127.0.0.1:<wsPort>`（默认 `39412`），绝不监听 `0.0.0.0` 或公网网卡。
- **跨站 WebSocket 劫持防护（Anti-CSWSH）**：在 `ws.WebSocketServer` 的 `verifyClient` / 升级握手阶段检查 HTTP `Origin` 请求头；凡携带浏览器网页 `Origin`（`http://` / `https://`）的握手直接拒绝（本地 Node MCP 进程无 `Origin` 头），同时要求携带配对签发的 Bearer Session Token（首次未配对连接除外）。
- **工具复用与硬拦截不可绕过**：所有来自外部 MCP 客户端的浏览器工具调用进入扩展后，必须完整经过 `toolRegistry.executeTool` 与 `securityGuard`；高危域名黑名单与浏览器受限协议（`chrome://`、`chrome-extension://`、`edge://`、`about:`）始终硬拦截，不可通过任何参数绕过。

### 2.3 配对审批时序

```mermaid
sequenceDiagram
  participant Client as "gemini-chrome-mcp"
  participant Host as "host.js (WS Server)"
  participant SW as "Service Worker"
  participant Pair as "pairing.html"
  participant User as "用户"

  Client->>Host: WS 握手 (clientName, 未携带 token)
  Host->>Host: 生成 requestId + 6 位验证码 (如 GMC-4829)
  Host->>SW: NativeReq: PAIR_REQUEST (requestId, clientName, pairCode)
  SW->>Pair: 打开独立弹窗 tabs.create (pairing.html?requestId=...)
  User->>Pair: 核对验证码并点击「批准配对」或「拒绝连接」
  Pair->>SW: RuntimeMsg: PAIRING_DECISION (requestId, approved)
  SW->>Host: NativeRes: 审批结果
  alt 用户批准
    Host->>Host: 签发随机 sessionToken 并登记 connectedClients
    Host->>Client: 返回 PAIRING_APPROVED + token
    Host->>SW: 推送最新 BRIDGE_STATUS_EVENT
  else 用户拒绝或超时
    Host->>Client: 返回拒绝错误并关闭未授权会话
  end
```

- 已授权会话支持在 `Options -> MCP 桥接` 中查看实时 `connectedClients` 列表并随时点击 **断开/撤销**，撤销后立即使对应 Token 失效并关闭该 WebSocket 连接。

---

## 3. 免 Key 本地 Gemini CLI 驱动（方案 C1）

### 3.1 进程启动与安全传参

- **无 Shell 注入启动**：本地宿主在 `geminiCliRunner.ts` 中解析 `gemini` 可执行文件路径（Windows 优先识别 `gemini.cmd` / `node.exe + gemini-cli` 入口或安全参数数组，不拼接未经转义的用户命令行字符串）。
- **Stdin 管道传入上下文**：统一采用 `gemini -m <modelId> -o stream-json -p ""`（空 `-p` 触发非交互模式并附加读取 `stdin`），将完整系统提示词、历史对话摘要与工具协议通过子进程 `stdin` 写入后立即 `.end()`，彻底规避 Windows `8191` 字符命令行长度上限。

### 3.2 流式 NDJSON 解析与双字段兼容

`geminiCliRunner` 按行读取 `stdout` NDJSON 事件，并向下游兼容多种版本结构：
1. **`init`**：记录真实 `sessionId` 与运行模型名。
2. **`message`**：提取 `role === 'assistant'` 的文本，支持 `delta: true` 增量片段与全量回包，通过 Native Messaging 经 Chrome Runtime Port 实时推送 `text_delta` 至 Sidepanel。
3. **`result`**：提取结束态 `usage` 统计（兼容顶层 `stats` 与嵌套 `result.stats` 下的 `prompt_tokens`/`input_tokens`、`response_tokens`/`output_tokens`、`total_tokens`）以及最终完整正文回落。
4. **`error` / 非零退出码**：捕获 `stderr` 与结构化错误体，转为可读中文错误（区分未登录、模型不可用、CLI 未安装）。

### 3.3 23 个浏览器工具闭环与中止控制

- **结构化工具调用协议**：`geminiCliProvider.ts` 在传入浏览器 `tools` 时，将精简工具清单与约定输出协议注入上下文，指示本地 CLI 需要操作页面时输出结构化协议块：
  ````text
  ```gemini_tool_call
  {"name": "read_page", "args": {"filter": "interactive"}}
  ```
  ````
  `geminiCliProvider` 在解析流式/完整响应时提取上述工具调用块，转换为标准 `LlmToolCall` 返回给现有 `agentRunner`；随后工具执行、Plan 审批、`PERMISSION_REQUIRED` 授权弹窗、截屏结果回传与多步续推全由既有的 `agentRunner` 自动完成，无需重复实现状态机。
- **真实测活（`pingProvider`）**：经 Native Messaging 触发宿主执行 `gemini --version`，返回真实 CLI 版本号（如 `0.51.0`）与实际检测耗时，并同步更新 `cliHostReady` 与状态徽标。
- **中止联动（`AbortSignal`）**：当用户在 Sidepanel 或页面悬浮按钮点击停止时，立即发送 `CLI_RUN_ABORT(runId)` 至本地宿主；Windows 下调用 `taskkill /PID <pid> /T /F` 清理整棵进程树，POSIX 下发送 `SIGTERM` 并兜底 `SIGKILL`。

---

## 4. 外部 MCP 服务器真实接入

在 `packages/mcp-bridge/src/externalMcpManager.ts` 中基于 `@modelcontextprotocol/sdk/client` 实现多服务器连接管理器：
- **双传输全支持**：同时支持 `stdio`（基于配置 `command`、`args`、`env`）与 `streamable-http`（基于配置 `url`）。
- **真实测活与工具发现**：提供 `EXTERNAL_MCP_PING` 与 `EXTERNAL_MCP_LIST_TOOLS` 接口，测活真实建立连接、拉取服务器 `tools/list` 并返回真实 `toolCount`、工具 Schema 与 RTT 耗时（`Options -> MCP 桥接` 的「测活」按钮不再返回模拟延迟）。
- **工具命名空间代理执行**：暴露 `EXTERNAL_MCP_CALL_TOOL`，在扩展侧 `agentRunner` 组装工具列表时，将已连接外部 MCP 工具映射为 `mcp__<serverId>__<toolName>`，使 Sidepanel 智能体可同时编排 Chrome 23 个浏览器工具与本地文件系统/GitHub 等外部 MCP 工具。

---

## 5. 跨平台 Native Messaging 宿主安装脚本

- **构建产物（`packages/mcp-bridge/dist/`）**：通过构建脚本产出独立可运行产物：
  - `dist/host.js`：Chrome Native Messaging 宿主入口；
  - `dist/mcp-server.js`：对应 `package.json` 中的 `bin: { "gemini-chrome-mcp": "./dist/mcp-server.js" }`，供 Gemini CLI / Antigravity / IDE 配置直接调用；
  - `dist/install-host.js`：一键注册与卸载脚本（支持 `--extension-id <ID>`、`--uninstall` 与 `--browser chrome|edge|chromium`）。
- **平台注册细节**：
  - **Windows**：在本地安装目录生成 `gemini-chrome-host.cmd`（直接调用当前机器 `process.execPath` 绝对路径运行 `host.js`，解决 Chrome 拉起宿主时缺少用户 PATH 的痛点），生成 `com.gemini_chrome.browser_bridge.json`（`allowed_origins: ["chrome-extension://<ID>/"]`），并写入注册表 `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.gemini_chrome.browser_bridge`（可选同步 Edge）。
  - **macOS / Linux**：生成含 `chmod +x` 权限的 `gemini-chrome-host.sh`，写入 `~/.config/google-chrome/NativeMessagingHosts/com.gemini_chrome.browser_bridge.json`（macOS 为 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/...`）。
- **配置页自省引导**：`McpTab.tsx` 读取真实 `chrome.runtime.id`，直接生成可一键复制的平台安装命令，并实时显示真实 Native Messaging 连接态与 WebSocket 监听端口状态（未连接时严禁显示虚假就绪状态）。

---

## 6. 分模块实施拆分与验收标准

为兼顾并发效率与文件零冲突，阶段 4 按模块拆分为以下 3 组任务依次或并行推进：

| 批次 | 负责模块 / 线程 | 改动边界 | 核心交付物 |
| :--- | :--- | :--- | :--- |
| **Part A** | `mcp-bridge`（新建独立 worktree 子代理） | `packages/shared/src/types/{bridge,messages}.ts`、`packages/mcp-bridge/**`、根 `pnpm-lock.yaml` | MCP SDK/WS 依赖接入、Native 帧与分片编码、WS 本地桥与防 CSWSH 配对流、`geminiCliRunner`、外部 MCP 管理器、`gemini-chrome-mcp` MCP Server、安装脚本与 Vitest 集成测试 |
| **Part B1** | `llm-agent`（复用既有线程） | `manifest.json`（+`nativeMessaging`）、`src/background/nativeBridgeClient.ts`、`service-worker.ts`、`src/llm/providers/geminiCliProvider.ts`、`providerHub.ts`、`agentRunner.ts` 等 | SW Native 宿主生命周期管理与分片收发、23 工具对外 RPC 执行、`geminiCliProvider` 流式推理与工具闭环、外部 MCP 工具接入与单测 |
| **Part B2** | `extension-ui`（复用既有线程，与 B1 文件零重叠可并行） | `src/lib/chrome.ts`、`src/stores/settingsStore.ts`、`src/pairing/PairingApp.tsx`、`src/options/tabs/McpTab.tsx`、`src/sidepanel/components/SidepanelHeader.tsx` | `PairingApp` 真实审批回传、`McpTab` 真实桥接状态/一键安装命令/外部 MCP 真实测活/客户端断开、`SidepanelHeader` 真实宿主指示灯与前端单测 |

### 验收标准
1. **自动化验证**：`pnpm -r typecheck` 全包 0 错误；`pnpm -r test`（`mcp-bridge` 与 `extension` 全部测试文件）100% 通过；`pnpm -r build` 完整构建扩展 4 目标与 `packages/mcp-bridge/dist/*`。
2. **静态合规**：`AGENTS.md` 规定红线全满足（扩展前端零新第三方依赖、`dist/content/*.js` 无顶层 ESM、无禁用紫与渐变、UI 无虚假就绪状态与阶段文案）。
3. **本机实机联调**：在 Windows 执行 `install-host` 完成注册，重新加载扩展后：
   - Sidepanel 选用「本地 Gemini CLI」驱动本机 `gemini 0.51.0` 免 API Key 执行流式问答与页面工具调用；
   - 运行 `gemini-chrome-mcp` 验证本地 WebSocket 握手、`pairing.html` 弹窗审批与外部调用扩展 23 个浏览器工具成功；
   - `McpTab` 对外部 stdio MCP Server 点击「测活」返回真实工具列表与 RTT。
