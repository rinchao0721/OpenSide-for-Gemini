# Gemini for Chrome 项目规划（ROADMAP）

> 项目规范见根目录 [AGENTS.md](AGENTS.md)，底层架构设计见 [docs/architecture-plan.md](docs/architecture-plan.md)。

## 进度总览

| 阶段 | 主题 | 状态 | 核心交付 |
| :--- | :--- | :--- | :--- |
| 阶段 0 | 工程脚手架与构建基线 | 已完成 | pnpm Monorepo、共享类型契约、4 目标 MV3 构建管线 |
| 阶段 1 | 核心扩展界面与视觉反馈 | 已完成 | Sidepanel / Options / Pairing / Blocked 页面、Shadow DOM 页面指示器 |
| 阶段 2 | 浏览器自动化执行引擎 | 已完成 | 23 个 CDP/DOM 工具、全站无障碍树、Tab Group 隔离、安全网关、Offscreen 保活 |
| 阶段 3 | 统一模型接入与多轮闭环 | 已完成 | 原生流式协议适配器、多轮 Agent 状态机、真实测活与模型拉取、Sidepanel 流式联调 |
| 阶段 3.5 | 模型选择简化与可扩展供应商 | 已完成 | 单主模型优先、预设与「自定义」三协议供应商目录、完整模型列表与读图标识 |
| 阶段 4 | 本地双向 MCP 桥接 | 已完成 | `packages/mcp-bridge`、Native Messaging 宿主、免 Key 本地 CLI、外部 MCP Server 接入 |
| 阶段 5 | 高级自动化与工作流 | 已完成 | Shortcuts 编排与触发、操作录制、`chrome.alarms` 定时任务、GIF 导出、语音输入 |
| **阶段 6** | **开源收官与商店合规发布** | **已完成** | `OpenSide for Gemini v0.1.0`、双通道构建、最小权限收敛、UI 极简收口、文档与 CWS 打包管线 |

---

## 一、已完成基线（阶段 0 – 阶段 3）

- **阶段 0 – 2**：确立 `shared` + `extension` + `mcp-bridge` 工作区结构；完成基于 Material Design 3 的浅/深双主题 UI、Shadow DOM 虚拟光标与蓝色呼吸边框、23 个浏览器工具、无障碍树提取（`all_frames: true`）、硬拦截安全网关与 Tab Group 标签分组。
- **阶段 3**：实现零外部重型 SDK 依赖的 `llm/` 层（SSE 解析、工具 Schema 清洗、多模态图文历史裁剪、Gemini / Vertex AI / OpenAI 兼容流式对接、`thoughtSignature` 透传、计划审批与权限拦截恢复闭环），并打通 Sidepanel 真实流式对话、会话摘要压缩及 Options 真实连通性检测与模型拉取。

---

## 二、当前优先 · 阶段 3.5：模型选择简化与可扩展供应商体系

### 2.1 单主模型优先（彻底解决切模型不同步问题）
- **数据结构与默认值**：
  - 在 `AgentRoleConfig` 中增加 `useSeparateRoleModels?: boolean`（默认 `false`），并升级默认内置模型为当前可用主力版本（`gemini-3.5-flash`、`gemini-3.1-pro-preview`、`gemini-3.5-flash-lite`），避免旧模型下线导致首次开箱 HTTP 404。
  - 在 `settingsStore` 的快照反序列化中做好平滑迁移（兼容用户历史缓存配置，自动将已失效的默认模型回退为当前启用且有效的模型）。
- **推理执行跟随规则**：
  - 当 `useSeparateRoleModels` 为 `false`（默认）时，`agentRunner` 的全步数推理以及 `find` 工具的语义检索模型统一使用当前选定主模型，不再暗中切换至其他角色模型；仅当用户显式开启分角色路由时，才启用独立的任务规划器与快速定位模型。
- **界面简化**：
  - 配置中心“模型与方案”页默认只呈现「当前模型」选择器与精简审批参数；「高级：分角色路由」折叠收起，默认关闭。
  - 侧边栏底部模型胶囊直接展示当前模型名称与服务商，支持直接切换已启用模型，同时保留轻量 Profile 方案快切。

### 2.2 可扩展供应商目录与「自定义」三协议支持
- **内置常用供应商预设库**（端点均按各厂商官方最新文档核对）：
  - **OpenAI 兼容生态**：DeepSeek（`https://api.deepseek.com/v1`）、Kimi 国内/国际（`https://api.moonshot.cn/v1` / `https://api.moonshot.ai/v1`）、智谱 BigModel / Z.ai（`https://open.bigmodel.cn/api/paas/v4` / `https://api.z.ai/api/paas/v4`）、阿里云百炼国内/国际（`https://dashscope.aliyuncs.com/compatible-mode/v1` / `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`）、MiniMax 国内/国际（`https://api.minimaxi.com/v1` / `https://api.minimax.io/v1`）、OpenRouter（`https://openrouter.ai/api/v1`）、Ollama 本地服务（`http://127.0.0.1:11434/v1`，允许无 Key 直连）。
  - **更名与目录交互**：将原默认项「OpenAI 兼容中转」更名为 **自定义**；服务商页点击底部 **「+ 添加供应商」** 后，右侧主区域切换为预设目录网格，可直接一键添加常用厂商或进入 **「创建自定义供应商」**。
- **自定义三协议全支持**：
  - 类型体系扩展 `anthropic-compat` 协议；「创建自定义供应商」支持用户在 `OpenAI 兼容`、`Gemini 原生`、`Anthropic 兼容` 三种协议间任选其一并自由配置 Base URL、API Key 与模型列表。
  - LLM 层新增轻量无依赖 `anthropicProvider.ts`，完整适配 `/v1/messages` 流式 SSE（含思维链、工具调用与图片块）、`/v1/models` 模型列表拉取及测活探测。

### 2.3 完整模型列表与读图能力标识
- **保留完整列表、全部可选**：拉取远端 `/models` 后不做强制过滤，保留全部返回模型供用户按需勾选；已手动开启的模型保持开启，新拉取到的模型默认设为未勾选，避免上百个冷门模型一次性涌入侧边栏下拉框。
- **列表检索与视觉标识**：配置中心模型管理区块支持关键字搜索过滤与全部启停操作，每个模型条目均清晰展示 **读图（支持图片输入）**、推理、工具调用能力标识；侧边栏模型选择列表中同步标注该模型是否支持读图，并补全跨厂商（Gemini、GPT-4o/4.1/5、Claude 3.x/4.x、Qwen-VL、GLM-4V 等）视觉能力推断逻辑。

### 2.4 本阶段页面同步去冗余与验收
- 清理本次重构直接触及的 4 个文件（`ModelsTab`、`RoutingTab`、`QuickSettingsDrawer`、`ComposerBar`）中的内部代号（如 `S2 抽屉`、`Navigator`、`small_fast`），其余界面文案收官清理在阶段 6 统一审计。
- **阶段验收标准**：`pnpm typecheck` 0 错误；补充单主模型跟随、Anthropic 兼容 SSE 解析与请求构建、读图能力识别、本地配置平滑迁移单测并通过；4 目标 `pnpm build` 与静态规范全通过；在 Chrome 实机加载验证 AI Studio、预设厂商与自定义三协议连通及多轮网页操作闭环。

---

## 三、后续核心里程碑（阶段 4 – 阶段 6）

### 阶段 4：本地双向 MCP 桥接与免 Key 本地 CLI（`packages/mcp-bridge`）
- **Native Messaging Host**：实现 `com.gemini_chrome.browser_bridge` 标准 stdio 宿主进程，配合本地 WebSocket 服务与 `manifest.json` 的 `nativeMessaging` 权限完成双向通道打通。
- **Chrome 对外暴露 MCP Server**：把 23 个浏览器工具以标准 MCP Server 暴露给 Gemini CLI、Antigravity 与 IDE，并在 [pairing.html](packages/extension/pairing.html) 实现首次配对与人工审批放行。
- **免 Key 本地 CLI Provider**：实现 `gemini-cli` 协议真实后端，支持侧边栏直接调用本机已登录的 `gemini` CLI，不再依赖云端 API Key；同时打通外部 MCP Server（`stdio` / `streamable-http`）真实工具发现与调用。
- **跨平台安装脚本**：提供 Windows（注册表 + `.bat`/Node）、macOS/Linux（NativeMessagingHosts JSON）一键注册脚本与健康探测，并在界面中按真实握手状态更新宿主就绪标识。

### 阶段 5：高级自动化与工作流闭环
- **Shortcuts 完整管理与执行**：支持新建、编辑、删除与域名前缀绑定，侧边栏输入 `/` 后直接触发预设工作流。
- **Record workflow 操作录制**：内容脚本捕获页面点击、输入、导航序列并自动沉淀为可回放的 Shortcut 模板。
- **定时任务（`chrome.alarms`）**：由 Service Worker 持久化调度周期任务，支持后台静默运行、结果通知及可选提示音。
- **真实 GIF 录制与语音输入**：Offscreen 内基于纯 JS GIF 编码器将采集帧合成为动图并开放 `gif_viewer.html` 预览下载；Composer 接入 Web Speech API 实现真实语音听写转文本。

### 阶段 6：开源收官、最小权限收敛与 Chrome Web Store 合规发布（已完成）
- **双通道编译裁剪与网页桥接（`A1`）**：通过编译期开关区分默认商店纯净版（`pnpm build` 100% Tree-shake 剥离网页自动化逻辑）与自托管实验版（`pnpm build:experimental`），支持显式开启且仅复用用户自行打开并已登录的网页标签页执行轻量纯文本对话。
- **独立命名、原创图标与开源协议（`B1`）**：扩展定名为 **`OpenSide for Gemini`（`v0.1.0`）**，统一更换为 MD3 原创几何图标（`16/32/48/128` PNG + 矢量徽标），补充标准 MIT `LICENSE`。
- **全面 UI 极简收口与开发者模式（`C1`）**：彻底清理演示触发条、模拟截图与假历史数据，接入极简空会话引导视图；将引擎工具调试台收归默认关闭的「开发者模式」开关。
- **最小权限收敛与商店打包管线（`D1`）**：将 `nativeMessaging` 迁移至 `optional_permissions` 并完善按需授权引导与后台动态监听；补齐中英文 `README.md`、`PRIVACY.md`、`docs/chrome-web-store-submission.md` 与零外部依赖的 `pnpm package:cws` 上架归档脚本。
