# OpenSide for Gemini Privacy Policy / 隐私政策

**Last Updated / 最后更新**: 2026-11-27  
**Applies to / 适用范围**: OpenSide for Gemini Chrome Extension (`v0.1.0`)

---

## English Version

### 1. Overview
OpenSide for Gemini is an independent, open-source Chrome extension. We respect your privacy and do **not** operate any developer-hosted backend servers, analytics trackers, or telemetry pipelines. All user configuration, conversations, workflows, and browser context stay under your direct control.

### 2. Data Stored Locally
All persistent extension data is stored exclusively on your device via Chrome's `chrome.storage.local` API:
- Model provider configurations (including API keys you enter, custom Base URLs, and enabled model lists)
- Agent profiles, permission policies, domain allowlists/blocklists, and workflow shortcuts/schedules
- Local chat session history and manually exported replay GIFs

### 3. Network Transmission & Third-Party LLM Providers
- **Direct User-Configured Requests Only**: When you actively submit a prompt or trigger a scheduled workflow task, the extension sends only the necessary conversation messages, page accessibility snapshots, and optional screenshots **directly** from your browser to the LLM API endpoint you explicitly configured (such as Google AI Studio, Vertex AI, OpenAI-compatible, or Anthropic-compatible providers).
- **No Intermediary Proxy**: The extension author never intercepts, proxies, logs, or collects your API keys, prompts, or browsing history. Any data processed by your chosen model provider is governed by that provider's own privacy policy and terms of service.

### 4. Sensitive Data Redaction & Security Guardrails
- **High-Risk Domain Hard Blocking**: Restricted browser schemes (`chrome://`, `chrome-extension://`, `edge://`, `about:`) and configurable sensitive domain patterns (such as banking, payment, and password-manager sites) are blocked by default.
- **Automatic Field Redaction**: Before capturing accessibility trees or screenshots on web pages, sensitive input fields (`password` inputs and token/secret fields) are masked locally whenever sensitive field redaction is enabled (on by default).

### 5. Optional Native Messaging & Local MCP Bridge
- The `nativeMessaging` permission is declared under `optional_permissions` and is **never requested during installation**.
- Only if you explicitly grant this permission in the Options page to connect local developer tools (such as local Gemini CLI or local MCP servers via `@gemini-chrome/mcp-bridge`), the extension communicates strictly over Chrome Native Messaging and the local loopback interface (`127.0.0.1`) with explicit 6-character pairing approval.

### 6. Data Deletion & User Control
You can inspect, edit, or delete API keys, conversation sessions, allowlisted sites, and exported GIFs directly within the extension UI at any time, or remove all extension data permanently by uninstalling the extension or clearing extension storage in Chrome.

---

## 中文版本

### 1. 总则
**OpenSide for Gemini** 是一款独立开发的开源 Chrome 扩展。开发者**不运营任何后端服务器、遥测收集或行为分析统计接口**。你的所有配置数据、对话记录与页面上下文均完全受限于你的本地设备与你主动配置的目标模型服务。

### 2. 本地存储数据范围
以下数据仅保存在你本机浏览器的 `chrome.storage.local` 中：
- 你配置的模型服务商信息（API Key、自定义端点 Base URL、已启用模型清单等）
- 运行方案（Profile）、站点黑白名单规则、快捷指令模板与本地定时任务配置
- 本地对话历史记录以及由你主动生成/导出的操作回放 GIF 记录

### 3. 网络请求与第三方模型服务商
- **仅在用户主动触发时直连**：仅当你主动提交对话、快捷指令或由你开启的定时任务到达触发时间时，扩展才会将当前任务必需的提示词、页面无障碍结构文本与（可选的）视口截图**直接**发送至你在配置中心自行选择并配置的大模型端点。
- **零中转代收集**：本扩展作者绝不会中转、记录或采集你的 API Key、网页正文或对话记录。你所选用的模型服务商如何处理其接收的请求数据，适用对应服务商的隐私政策。

### 4. 敏感字段脱敏与高危隔离
- **高危域与受限页强制拦截**：浏览器内部协议页（`chrome://`、`chrome-extension://`、`edge://`、`about:`）以及预设/自定义敏感域名黑名单（银行、支付、密码管理器等）享有最高拦截优先级。
- **密码与令牌自动遮罩**：默认开启敏感字段脱敏，在提取页面无障碍树或执行页面采样截屏前自动在本地对密码与令牌类输入值进行遮罩处理。

### 5. 可选的本机通信（`nativeMessaging`）权限
- `nativeMessaging` 作为 `optional_permissions`（按需可选权限）声明，安装扩展时不申请。
- 仅当你需要在配置中心连接本机工具（本地 Gemini CLI 或 `@gemini-chrome/mcp-bridge`）并主动点击授权按钮后，扩展才会通过 Chrome Native Messaging 与本机回环地址（`127.0.0.1`）通信，且任何外部 MCP 客户端接入均须经过独立配对码人工确认。

### 6. 数据控制与清除
你可以随时在扩展内部界面删除历史会话、撤销站点白名单授权、清空 API Key 或清除导出的 GIF；卸载扩展或清除 Chrome 扩展存储即可彻底删除所有本地留存数据。
