# OpenSide for Gemini

> 面向 Chrome Manifest V3 的开源多模型侧边栏智能体与双向 MCP 浏览器助手（独立净室实现，采用 MIT 协议开源，非 Google 官方产品）。

OpenSide for Gemini 将 Chrome 原生侧边栏（Side Panel）、多轮浏览器自动化执行引擎（CDP / 无障碍树 / DOM 操作）以及双向本地 MCP 桥接能力结合在一起：既可以直连官方或兼容大模型 API 在浏览器侧边栏独立完成复杂网页任务，也可以通过可选的本地宿主将浏览器安全地暴露给 Gemini CLI、IDE 等外部智能体协作。

---

## 核心特性

### 1. 多模型统一接入与单主模型优先
- **零重型外部 SDK 依赖**：基于浏览器原生 `fetch` + `ReadableStream` SSE 协议解析。
- **内置常用协议与扩展目录**：原生支持 Google AI Studio（`gemini-api`）、Google Vertex AI（`vertex-ai`）、OpenAI 兼容（`openai-compat`）、Anthropic 兼容（`anthropic-compat`）与免 Key 本地 CLI（`gemini-cli`）；配置中心内置常用国内外预设服务商并支持创建三协议自定义服务商。
- **单主模型优先**：日常对话与浏览器操作默认统一跟随选定的主模型；同时保留可选的分角色路由（折叠高级选项）与多场景 Profile 运行方案切换。
- **模型能力感知**：完整拉取远端模型列表并按需启用，支持关键字检索与多模态读图能力识别。

### 2. 浏览器自动化执行引擎与视觉反馈
- **23 项浏览器控制工具**：覆盖全站无障碍树读取（含跨 iframe `read_page` / `find`）、键盘输入与表单填写（`form_input` / `computer`）、页面导航（`navigate`）、标签页与专用 Chrome Tab Group 管理（`tabs_context` / `tabs_create`）、可控脚本执行与开发者上下文读取（`javascript_tool` / `read_console_messages` / `read_network_requests`）。
- **页面执行指示反馈**：基于 Shadow DOM 注入虚拟光标、点击波纹与蓝色呼吸边框提示，同时支持一键中止任务（快捷键与侧边栏停止按钮）。

### 3. 本地安全防线与隐私脱敏
- **高危域名硬拦截**：针对网银、支付、密码管理器及浏览器内置受限页（`chrome://`、`chrome-extension://`、`edge://`、`about:`）实施最高优先级硬拦截，高于任何白名单或自动托管设置。
- **分级站点审批**：支持「单次允许」「本次拒绝」与「本站始终允许」，并可随时在配置中心撤销已授权站点。
- **敏感字段自动脱敏**：执行 `read_page` 无障碍树提取与视口截屏前自动遮罩密码框与令牌输入框内容。

### 4. 本地双向 MCP 桥接（可选权限）
- **最小权限收敛**：扩展默认不强制要求 `nativeMessaging` 权限；仅当你需要使用本地 Gemini CLI 或连接外部 MCP 客户端时，在配置中心按需授予即可。
- **双向安全通道**：通过 `packages/mcp-bridge` 提供 Chrome Native Messaging 宿主与本地回环 `127.0.0.1` WebSocket 桥接，附带 6 位配对码人工确认与客户端吊销管理。
- **双向互通**：既可以让外部客户端（如 Gemini CLI / IDE）调用扩展内置浏览器工具，也能让侧边栏智能体调用本地配置的外部 MCP Server（`stdio` / `streamable-http`）。

### 5. 高级自动化、录制与工作流
- **Shortcuts 斜杠快捷指令**：在输入栏输入 `/` 快速检索并触发域名绑定或通用任务模板，支持工作流录制自动生成可复用模板。
- **定时任务调度**：基于 `chrome.alarms` 按天或固定间隔自动唤醒执行后台网页任务，支持静默运行或弹窗提示及 Web Audio 提示音。
- **操作回放 GIF 与语音听写**：内置纯 TypeScript GIF89a 编码器合成操作关键帧回放动图并在独立查看器下载；支持浏览器原生 Web Speech API 语音听写转文本。

---

## 双通道构建说明

为兼顾 Chrome Web Store 上架审核规范与开源自托管灵活性，本仓库提供两种构建通道：

| 构建命令 | 目标版本 | 说明 |
| :--- | :--- | :--- |
| `pnpm build` | **商店纯净版（默认）** | 通过编译期常量折叠完全移除实验性 `gemini.google.com` 网页桥接代码与界面入口，适用于 Chrome Web Store 上架提审及常规分发。 |
| `pnpm build:experimental` | **自托管实验版** | 启用默认关闭的 `gemini.google.com` 已登录标签页实验对话桥接（复用用户自行打开并已登录的网页标签页，零 Cookie 读写）。仅限本地加载解包开发体验。 |
| `pnpm package:cws` | **商店发布包** | 自动执行纯净构建、`dist/` 合规静态审计并输出可上传至 Chrome Web Store Developer Dashboard 的 `.zip` 压缩包至 `release/`。 |

---

## 快速开始

### 环境要求
- Node.js `>= 20`
- pnpm `>= 10`（本仓库使用 `pnpm@12.14.0`）
- Chrome / Chromium `>= 116`

### 安装与构建

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

构建完成后：
1. 打开 Chrome 地址栏进入 `chrome://extensions/`。
2. 打开右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择 `packages/extension/dist`。
4. 点击扩展图标或按 `Ctrl+E`（macOS 为 `Command+E`）打开侧边栏。
5. 前往 **配置中心 → 模型服务**，填入 Google AI Studio、Vertex AI 或兼容服务商的 API Key 即可开始使用。

### 本地 MCP 桥接与免 Key Gemini CLI（可选）

如果你需要让外部 MCP 客户端操控当前 Chrome，或在侧边栏直接调用本机已登录的 `gemini` CLI：

1. 构建全部工作区包（含 `packages/mcp-bridge`）：
   ```bash
   pnpm build
   ```
2. 在扩展管理页复制当前扩展的 32 位 **Extension ID**，执行跨平台宿主注册命令：
   ```bash
   pnpm --filter @gemini-chrome/mcp-bridge run install-host -- --extension-id <YOUR_EXTENSION_ID>
   ```
3. 打开扩展 **配置中心 → MCP 桥接**（或 **模型服务 → 本地 Gemini CLI**），点击 **「授予本机通信权限」** 同意浏览器弹出的一次性 `nativeMessaging` 授权，然后点击重连即可启用。

---

## 仓库目录结构

```text
.
├── packages/
│   ├── shared/          # 跨端共享 TypeScript 契约、预设目录与默认配置
│   ├── extension/       # Chrome MV3 扩展源码（Sidepanel / Options / Pairing / SW / Content Scripts）
│   └── mcp-bridge/      # Node.js Native Messaging 宿主、WS 桥接服务、MCP Server 与安装脚本
├── scripts/
│   ├── build-experimental.mjs  # 跨平台实验版构建入口
│   └── package-cws.mjs         # CWS 商店包校验与 ZIP 打包脚本
├── docs/                # 架构演进文档与 Chrome Web Store 审核提交清单
├── PRIVACY.md           # 中英双语隐私政策
└── LICENSE              # MIT 开源许可证
```

---

## English Quick Start

**OpenSide for Gemini** is an independent, MIT-licensed open-source Chrome Manifest V3 extension that brings multi-provider LLM reasoning, Chrome DevTools / Accessibility browser automation (23 tools), strict domain safety guardrails, workflows/alarms, and an optional bidirectional MCP / Native Messaging bridge into Chrome's native Side Panel.

- **Clean CWS Build**: `pnpm install && pnpm build` (excludes experimental web-session adapters and outputs extension bundles to `packages/extension/dist`).
- **Package for Chrome Web Store**: `pnpm package:cws` (runs typecheck/clean build, audits MV3 bundles, and writes `release/openside-for-gemini-v0.1.0-cws.zip`).
- **Verification**: `pnpm typecheck && pnpm test`.
- **Disclaimer**: OpenSide for Gemini is an independent open-source project and is not affiliated with, endorsed by, or an official product of Google LLC.
