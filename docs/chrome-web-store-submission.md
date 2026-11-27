# Chrome Web Store (CWS) 上架提交材料与自审清单

本文档面向 **OpenSide for Gemini (`v0.1.0`)** 在 Chrome Web Store Developer Dashboard 填写商店信息、Single Purpose（单用途声明）、权限说明、隐私披露及打包提审使用。

---

## 一、Single Purpose（单用途声明）

> 可直接复制到 CWS Dashboard 的 **Single Purpose Description** 字段：

**English（Dashboard 必填）**：
> OpenSide for Gemini provides a unified browser side panel AI assistant that reads and interacts with user-authorized web pages using user-configured LLM providers to automate repetitive browsing workflows safely.

**中文对照**：
> OpenSide for Gemini 提供统一的浏览器侧边栏 AI 智能体助手，借助用户自主配置的大模型服务读取并操控经用户授权的网页，以安全高效地完成日常网页自动化任务。

---

## 二、Permissions Justification（权限逐项说明）

### 2.1 必选权限（`permissions`，共 11 项）

| 权限名称 | CWS 审核英文 Justification（可直接复制填写） | 中文用途说明 |
| :--- | :--- | :--- |
| `sidePanel` | Hosts the primary AI chat workspace, plan approval flow, and quick settings drawer natively inside Chrome's Side Panel alongside the active web page. | 在 Chrome 原生侧边栏内承载主对话区、方案审批流与快捷控制界面。 |
| `storage` | Persists user-configured LLM provider endpoints, API keys, agent profiles, domain allowlists/blocklists, workflow shortcuts, and scheduled task definitions locally on the device (`chrome.storage.local`). | 在本地持久化模型端点、API Key、方案、安全黑白名单、快捷指令与定时任务设置。 |
| `activeTab` | Grants temporary user-invoked access to inspect the active tab's URL, domain, and viewport when the user captures a screenshot or submits a page task. | 在用户主动触发任务或截图附带时读取当前活动标签页的基础信息与视口上下文。 |
| `tabs` | Reads tab metadata (URL/title/status), switches between user-selected tabs, opens or closes managed automation tabs, and captures visible tab screenshots for multimodal vision analysis. | 读取标签页信息、切换/创建受控任务标签页，以及采样视口图像供多模态模型读取。 |
| `tabGroups` | Organizes tabs opened or controlled during automated agent tasks into a clearly color-coded Chrome Tab Group so users can visually distinguish and control agent-managed tabs. | 将智能体创建或操控的标签页自动归类至独立彩色 Chrome 分组，便于用户直观隔离与管理。 |
| `scripting` | Injects the visual cursor/border feedback overlay, the shadow-resilient accessibility tree extractor (`read_page`), and the optional user-triggered workflow recorder into allowed non-restricted tabs. | 向已授权且非受限网页注入 Shadow DOM 视觉提示框、无障碍树提取器与工作流交互录制监听器。 |
| `alarms` | Schedules persistent local periodic automation workflows configured by the user in the extension Options page, triggering background execution cleanly inside MV3 Service Worker lifecycle constraints. | 根据用户在配置中心启用的定时任务，在 MV3 生命周期约束下可靠地按周期唤醒执行。 |
| `notifications` | Displays desktop completion or failure alerts to the user after a background scheduled task finishes executing. | 后台定时任务执行结束（成功或报错）时向用户发送桌面通知提醒。 |
| `offscreen` | Creates a short-lived MV3 Offscreen Document solely to compose captured frames into downloadable replay GIFs (Canvas/ImageData) and play subtle Web Audio completion chimes when enabled. | 借由 MV3 Offscreen Document 完成静态画布帧采集、GIF89a 动图编码与可选 Web Audio 提示音播放。 |
| `debugger` | Attaches the Chrome DevTools Protocol (`chrome.debugger`) strictly on user-approved tabs when automated precision input, network request diagnostics, console log inspection, or screenshot sampling cannot be performed via standard DOM APIs. | 仅在经用户授权的任务标签页上挂载 CDP，用于精准键鼠模拟、Console/Network 故障诊断与高清视口采样。 |
| `webNavigation` | Tracks top-level navigation and frame readiness during multi-step browser tasks and active workflow recording so actions wait reliably for page transitions. | 在多步浏览器自动化及流程录制过程中监听导航与页面加载完成状态。 |

### 2.2 可选权限（`optional_permissions`，共 1 项）

| 权限名称 | CWS 审核英文 Justification（可直接复制填写） | 中文用途说明 |
| :--- | :--- | :--- |
| `nativeMessaging` | Requested only when the user clicks to enable the optional local MCP bridge or local Gemini CLI integration in Options. Communicates strictly with the user-installed local host (`com.gemini_chrome.browser_bridge`) over localhost with explicit 6-character pairing approval. | 默认不申请；仅当用户在设置页手动点击授权启用本地 MCP 桥接或本地 CLI 时申请，用于与本机安装的宿主进程双向通信。 |

### 2.3 主机权限（`host_permissions: ["<all_urls>"]`）

**CWS 审核英文 Justification**：
> The extension acts as a general-purpose user-driven browser assistant that reads page structure, highlights interacted elements, and automates clicks/inputs across any arbitrary website the user visits and actively instructs the agent to work on. Because users may invoke the assistant on any custom web app, documentation site, enterprise portal, or shopping/search page, specific domains cannot be enumerated in advance. Sensitive schemes (`chrome://`, `chrome-extension://`, `edge://`, `about:`) and user/default high-risk domain blocklists (banking, payment, password managers) are strictly hard-blocked in code before any script injection or debugger attachment, and password/token inputs are locally redacted by default.

---

## 三、Remote Code（无远程代码声明）

> CWS Dashboard 勾选 **No, I am not using Remote code**：

**English**：
> All JavaScript, HTML, CSS, and TypeScript logic—including protocol adapters (`fetch` + SSE stream parsers), the pure TypeScript GIF89a/LZW encoder, and all browser tool handlers—are fully bundled offline inside the uploaded extension package. No remote scripts, remote UI templates, or `eval()` payloads are ever downloaded or executed. Network requests only exchange JSON text or user-attached image payloads with user-configured LLM endpoints or user-configured local MCP servers.

---

## 四、Privacy Practices（数据披露勾选建议）

1. **是否收集用户数据**：选择收集仅限于实现功能所需的直连转发范围（实际由用户自配 API Key 发往用户指定的第三方模型端点，开发者服务器 0 收集），可在 CWS 表单如实勾选 **Website content** / **Authentication information** 仅在用户主动触发配置后本地使用或直连用户指定 API 端点，并附 [PRIVACY.md](../PRIVACY.md) 托管链接（如 GitHub raw/blob URL）。
2. **三项认证声明（Certify）**：全部勾选确认不向第三方出售用户数据、不将用户数据用于广告/征信、仅用于上述单用途核心功能。

---

## 五、人工审核演示流程建议（Reviewer Testing Instructions）

> 建议同时录制一段 1~2 分钟的无声演示视频（或直接在 Dashboard Testing Instructions 中说明步骤），降低 `debugger` + `<all_urls>` 深审往返沟通成本：

1. Install the unpacked/store extension and open the Side Panel (`Ctrl+E` / toolbar icon).
2. Navigate to a standard public webpage (e.g. `https://example.com` or `https://developer.chrome.com`).
3. Open **Options -> 模型服务 (Models)**, select **Google AI Studio** or **自定义 (OpenAI-compatible)**, paste a test API key, click **测试连通性 (Test Connectivity)**, and confirm a positive latency badge.
4. Return to the Side Panel, submit a prompt (e.g., `"Summarize the current page heading and links"`).
5. Observe the visual permission request / Tab Group highlight, Shadow DOM border feedback, tool call timeline (`read_page`), and streamed response in the Side Panel.
6. Demonstrate hard-block behavior by attempting an action on a blocked domain rule in **安全与快捷指令** or `chrome://settings` (extension cleanly blocks and renders the protection notice without script injection).

---

## 六、打包与提审前自检 Checklist

- [ ] 确认未带入任何实验网页桥接开关：使用 `pnpm package:cws` 生成 `release/openside-for-gemini-v0.1.0-cws.zip`。
- [ ] 确认 `pnpm typecheck` 与 `pnpm test` 全部通过（0 错误、0 跳过）。
- [ ] 确认压缩包根目录直接包含 `manifest.json`（而非多套一层 `dist/` 文件夹）。
- [ ] 确认 `manifest.json` 版本号与商店草稿版本号一致（`0.1.0`），`permissions` 仅 11 项且 `nativeMessaging` 位于 `optional_permissions`。
- [ ] 确认 `icons` 包含 16 / 32 / 48 / 128 四档 PNG 资产；准备商店宣传图（1280×800 截图 2~5 张、440×280 小宣传图 1 张）。
- [ ] 在 GitHub 仓库托管 [PRIVACY.md](../PRIVACY.md) 并在 CWS Dashboard 填写其公开访问链接。
