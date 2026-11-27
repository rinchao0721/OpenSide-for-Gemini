# OpenSide for Gemini

开源的 Chrome 侧边栏智能体：在侧边栏里用大模型直接操作网页，也能通过本地 MCP 桥接把浏览器交给 Gemini CLI、IDE 等外部智能体使用。

MIT 协议，独立开源项目，非 Google 官方产品。

## 功能

- **多模型接入**：Google AI Studio、Vertex AI、OpenAI 兼容、Anthropic 兼容接口，以及免 API Key 的本地 Gemini CLI。默认一个主模型负责全部推理。
- **网页自动化**：读取页面结构、点击、输入、填表、导航、管理标签页、截图。任务所在的标签页自动归入一个标签组，每个组对应一个会话，会话保存在本地。
- **安全防线**：
  - 网银、支付、密码管理器等高危域名和浏览器内置页面始终拦截；
  - 敏感操作逐站点审批；
  - 读取页面和截图前自动遮挡密码、验证码等敏感输入框。
- **MCP 桥接（可选）**：外部客户端可以调用浏览器工具，敏感操作在扩展内审批；侧边栏也能调用本地配置的 MCP Server。连接需要配对码确认，本机通信权限按需授予。
- **自动化**：斜杠快捷指令、工作流录制、定时任务、操作回放 GIF、语音听写。
- **界面**：中英双语，浅色/深色主题。

## 快速开始

需要 Node.js 20+、pnpm（仓库指定 `pnpm@12.14.0`）、Chrome 116+。

```bash
pnpm install
pnpm build
```

1. 打开 `chrome://extensions/`，开启开发者模式。
2. 点击“加载已解压的扩展程序”，选择 `packages/extension/dist`。
3. 点击扩展图标或按 `Ctrl+E`（macOS 为 `Command+E`）打开侧边栏。
4. 在“设置 → 模型服务”中填入 API Key。

### 本地 MCP 桥接 / Gemini CLI（可选）

```bash
pnpm --filter @gemini-chrome/mcp-bridge run install-host -- --extension-id <扩展 ID>
```

然后在“设置 → MCP 桥接”中授予本机通信权限并重连。

## 构建命令

| 命令 | 说明 |
| :--- | :--- |
| `pnpm build` | 默认构建，用于商店分发 |
| `pnpm build:experimental` | 额外启用实验性网页对话桥接（复用已登录的 gemini.google.com 标签页），仅供本地使用 |
| `pnpm package:cws` | 构建、做合规检查，并在 `release/` 生成商店上传包 |
| `pnpm typecheck` / `pnpm test` | 类型检查 / 单元测试 |

## 目录

```text
packages/
  shared/      共享类型、预设与默认配置
  extension/   Chrome 扩展（侧边栏、设置页、后台、内容脚本）
  mcp-bridge/  本地宿主：Native Messaging、WebSocket 桥接、MCP Server
scripts/       实验版构建与商店打包脚本
docs/          商店提交说明
PRIVACY.md     隐私政策（中英）
```

## English

OpenSide for Gemini is an open-source Chrome side panel agent. It drives web pages with Gemini or any compatible LLM, and can optionally expose the browser to external agents (Gemini CLI, IDEs) through a local MCP bridge.

```bash
pnpm install && pnpm build   # then load packages/extension/dist as an unpacked extension
```

MIT licensed. An independent project, not affiliated with or endorsed by Google.
