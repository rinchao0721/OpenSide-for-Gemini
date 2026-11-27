# 阶段 6：Chrome Web Store 合规发布、UI 极简收官与实验网页桥接设计方案

> **已确认定稿配置**：扩展显示名称 **`OpenSide for Gemini`** · 首发版本号 **`0.1.0`** · 开源协议 **MIT** · 方案基线 **A1 + B1 + C1 + D1**
>
> 关联基线：[AGENTS.md](../AGENTS.md) · [ROADMAP.md](../ROADMAP.md) · [阶段 4 架构文档](./stage4-mcp-bridge-plan.md) · [阶段 5 架构文档](./stage5-automation-workflow-plan.md)

---

## 一、阶段 6 目标与已确认方案（A1 + B1 + C1 + D1）

本项目已完成阶段 0 至阶段 5 的全部核心能力建设，阶段 6 作为收官发布阶段，面向**开源发布**与 **Chrome Web Store（CWS）上架过审**两大目标推进。根据用户已确认的决策组合（`A1 + B1 + C1 + D1`），确立以下四条工程基线：

1. **A1 双通道构建（商店纯净版 + 自托管实验版）**：
   - 默认构建 `pnpm build` 生成 **CWS 商店纯净版**：在编译期通过宏定义彻底裁剪 `gemini-web-bridge`（`gemini.google.com` 实验性网页桥接）协议入口、界面卡片与 DOM 注入脚本，确保商店审核包内零第三方已登录网页自动化代码。
   - 自托管构建 `pnpm build:experimental` 生成 **开源实验版**：保留并激活默认关闭的 `gemini.google.com` 已登录网页标签页对话桥接通道，供本地加载解包开发者按需使用。
2. **B1 合规命名、原创几何图标与 MIT 协议**：
   - 为降低 CWS 商标审核退回风险（Google 品牌规范不建议将 `Gemini` 作为第三方扩展主名主体，且 CWS 不建议在扩展名中附加 `for Chrome`），扩展显示名将待用户最终拍板后统一替换（备选：`OpenSide for Gemini` / `OpenPilot for Gemini` / `Open Gemini for Chrome`，拼写修正 `chorme` → `Chrome`），并在描述中显式声明「非官方开源项目」。
   - 替换与官方高度相似的单四角星图标为**原创 Material Design 3 极简几何徽标**（圆角浏览器窗口 + 侧栏分栏 + 极简导标），坚持 Google Blue 主色（Light `#0B57D0` / Dark `#A8C7FA`，0 紫色、0 渐变），补全 `16 / 32 / 48 / 128` 四档 PNG 资源。
   - 在仓库根目录新增标准 **MIT** 开源许可证 `LICENSE`。
3. **C1 全量 UI 极简收口、空会话引导与开发者模式**：
   - 彻底移除侧边栏顶部「运行页面交互演示」触发条、模拟状态机（`demoStatus` / `runPageDemo` / `stopPageDemo`）、伪造截图 `MOCK_SCREENSHOT_SVG` 兜底与假历史预置会话，改为纯净空会话启动与 MD3 引导视图。
   - 将偏面向开发者的「工具调试台（23 个引擎工具）」（`EngineToolsDrawer`）收归配置中心默认关闭的 `developerMode` 开关控制，日常默认界面保持原生克制。
   - 全量清扫跨文件研发期内部代号与占位数据（如 `S2`、`small_fast`、`Navigator`、`bank.example.com`、硬编码本地路径与演示引导文案）。
4. **D1 最小权限收敛与 CWS 合规包**：
   - 将 `manifest.json` 中仅本地 MCP / Gemini CLI 桥接所需的 `nativeMessaging` 权限从 `permissions` 迁移至 `optional_permissions`，打通前端点击手势按需授权、后台静态权限守卫与运行时权限动态监听完整闭环。
   - 交付 `README.md`、`PRIVACY.md`、`docs/chrome-web-store-submission.md`（单用途声明、逐项权限解释与审核测试清单），并新增零外部依赖的 `pnpm package:cws` 一键上架 ZIP 打包管线。

---

## 二、A1：双通道编译开关与实验性 `gemini.google.com` 网页桥接设计

### 2.1 编译期特征开关与跨平台构建命令

- **编译期常量定义**：
  - 在 `packages/extension/vite.config.ts`、`packages/extension/vite.config.sw.ts` 及 `packages/extension/vitest.config.ts` 中基于环境变量注入全局编译期布尔字面量：
    ```ts
    const enableExperimentalWebBridge = process.env.EXPERIMENTAL_WEB_BRIDGE === '1';
    // define: { __ENABLE_EXPERIMENTAL_WEB_BRIDGE__: JSON.stringify(enableExperimentalWebBridge) }
    ```
  - 内容脚本入口（`vite.config.content.ts`、`vite.config.a11y.ts`）不依赖模型通道，保持轻量独立。
- **类型声明与统一读取器**：
  - 新增 [packages/extension/src/vite-env.d.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/vite-env.d.ts) 声明 `declare const __ENABLE_EXPERIMENTAL_WEB_BRIDGE__: boolean;`。
  - 新增 [packages/extension/src/lib/featureFlags.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/lib/featureFlags.ts)，导出 `isExperimentalWebBridgeEnabled(): boolean`（同时做 `typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined'` 防护，确保纯 Node 工具链直接导入时安全回退为 `false`）。
- **Rollup 死代码消除保障**：
  - 在 `providerHub.ts`、`ModelsTab.tsx` 等分支直接以内联布尔条件结合动态/条件守卫配合 Vite `define` 字面量替换，使 `pnpm build`（纯净模式 `false`）的 Rollup 打包阶段将 `geminiWebBridgeProvider` 的实现、选择器常量及 `gemini.google.com` 字串彻底 Tree-shake 剔除，商店包产物中做到 **0 字节残留**。
- **跨平台构建脚本**：
  - 鉴于 Windows PowerShell 不支持类 Unix `ENV=1 cmd` 前置写法，在根目录新增 [scripts/build-experimental.mjs](file:///F:/dev/gemini%20for%20chrome/scripts/build-experimental.mjs)，以 `process.env.EXPERIMENTAL_WEB_BRIDGE = '1'` 调用 `pnpm -r build`。
  - 在根目录 [package.json](../package.json) 新增 `"build:experimental": "node scripts/build-experimental.mjs"`。

### 2.2 实验性网页桥接模块设计（仅实验构建激活，默认禁用）

- 新增文件：[packages/extension/src/llm/providers/geminiWebBridgeProvider.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/llm/providers/geminiWebBridgeProvider.ts)。
- 接入位置：[packages/extension/src/llm/providerHub.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/llm/providerHub.ts) 的 `checkProviderCredentials`、`streamCompletion`、`pingProvider`、`fetchProviderModels`。
- **严格合规与安全运行边界**：
  1. **不窃取凭据、不触碰 Cookie**：绝不请求 `cookies` 权限，绝不读取、缓存或转发任何认证 Cookie 与 Session Token；仅通过 `chrome.tabs.query({ url: ['https://gemini.google.com/*'] })` 检索用户**自行打开并已登录**的网页标签页。
  2. **不后台静默拉起隐藏页面**：若未找到可用 `gemini.google.com` 标签页或页面处于登录引导/验证码状态，立即向用户返回清晰可操作错误（提示先在浏览器标签页手动打开并登录 `gemini.google.com`），绝不在后台静默新建隐藏窗格或绕过认证校验。
  3. **显式按需脚本执行与轻量化范围**：用户选中已激活该开关的 `gemini-web-bridge` 发送消息时，通过 `chrome.scripting.executeScript` 在用户授权访问的目标标签页内执行一次性输入填充、提交与增量节点轮询，按 `text_delta` 增量透传至侧边栏流式时间线。
  4. **能力边界声明**：该通道明确标记为**仅支持轻量纯文本对话**，不挂载多轮浏览器工具调用与图传能力，界面保留醒目风险提示，提醒页面改版可能导致通道短暂不可用。
- **模型目录与探测逻辑**：
  - `fetchGeminiWebBridgeModels` 返回本地预置单条目（`gemini-web-session`），不发起非官方私有接口枚举请求。
  - `pingGeminiWebBridgeProvider` 检查当前是否存在可访问且已就绪输入框的 `gemini.google.com` 标签页并返回实测延迟或未就绪原因。

### 2.3 配置迁移与界面条件过滤

- **数据迁移与默认快照**（[settingsStore.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/stores/settingsStore.ts)）：
  - 在纯净版构建中，`getDefaultSnapshot()` 与 `sanitizeSnapshot(raw)` 在过滤服务商列表时自动剔除 `protocol === 'gemini-web-experimental'` 条目；实验版构建保留该默认条目但强制 `enabled` 默认为 `false`（仅用户主动切换开关或保留历史已开启配置后启用）。
  - 若旧版本缓存的 `activeProfile` 中的 `navigator` / `planner` / `smallFast` 指向被剔除的 `gemini-web-bridge`，`sanitizeSnapshot` 通过现有回退机制自动迁移至当前有效且已启用的主模型，避免侧边栏报错卡死。
- **界面渲染守卫**（[ModelsTab.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/options/tabs/ModelsTab.tsx)）：
  - 仅在 `isExperimentalWebBridgeEnabled()` 为 `true` 时保留 `Web Session` 协议标识映射与告警说明卡；纯净版构建中完全不呈现相关协议卡片、下拉项与提示文案。

---

## 三、B1：品牌命名、原创 MD3 图标资产与许可证

### 3.1 名称与标识替换清单（待用户确认最终名称后统一落盘）

- 结合 CWS 商标政策审查结论与用户当前偏好，提供 3 个命名选项待确认（见正文询问）：
  - 推荐名：`OpenSide for Gemini`（独立产品主名 + `for Gemini` 兼容说明，规避 Google 双商标冲突）
  - 备选名 1：`OpenPilot for Gemini`
  - 备选名 2：`Open Gemini for Chrome`（修正 `chorme` 拼写）
- 名称选定后，同步全量替换以下 7 处展示标题与说明：
  1. [packages/extension/public/manifest.json](file:///F:/dev/gemini%20for%20chrome/packages/extension/public/manifest.json)：`name`、`description`（补充开源独立项目说明）、`action.default_title`、`commands.toggle-side-panel.description`。
  2. [packages/extension/sidepanel.html](file:///F:/dev/gemini%20for%20chrome/packages/extension/sidepanel.html)：`<title>`。
  3. [packages/extension/options.html](file:///F:/dev/gemini%20for%20chrome/packages/extension/options.html)：`<title>`。
  4. [packages/extension/pairing.html](file:///F:/dev/gemini%20for%20chrome/packages/extension/pairing.html)：`<title>`。
  5. [packages/extension/blocked.html](file:///F:/dev/gemini%20for%20chrome/packages/extension/blocked.html)：`<title>`。
  6. [packages/extension/gif_viewer.html](file:///F:/dev/gemini%20for%20chrome/packages/extension/gif_viewer.html)：`<title>`。
  7. [packages/extension/src/sidepanel/components/SidepanelHeader.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/sidepanel/components/SidepanelHeader.tsx)：左侧标题文案（保持简短，确保侧边栏窄宽下 MCP 状态胶囊与右侧按钮组不挤压折行）。

### 3.2 原创 MD3 极简几何图标资产

- **设计规范**：严格遵循 [AGENTS.md](../AGENTS.md) 视觉规范，采用 Google Blue 单色调实色几何构图（Light `#0B57D0` / Dark `#A8C7FA`，0 紫色、0 `linear-gradient`），彻底移除与官方品牌雷同的孤立四角星造型，改为**「圆角浏览器窗口轮廓 + 右侧智能侧边栏高亮分栏 + 极简导标」**：
  - 矢量组件 [packages/extension/src/components/GeminiLogo.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/components/GeminiLogo.tsx) 使用 `var(--m3-primary)`（或沿用统一品牌色变量 `--m3-star` 指向 Google Blue）绘制纯 SVG 几何徽标，兼容 16px–24px 高分屏锐利显示。
- **PNG 图标生成与补全**：
  - 使用零外部依赖的临时本地 Node PNG 栅格化脚本（仅生成静态像素矩阵并以 Node 内置 `zlib.deflateSync` 写入合规 PNG IHDR/IDAT/IEND 块，用毕删除临时脚本），输出 4 档规范尺寸至 `packages/extension/public/icons/`：
    - `icon-16.png`（16×16，工具栏标准尺寸）
    - `icon-32.png`（32×32，Windows / Retina 工具栏高清尺寸）
    - `icon-48.png`（48×48，扩展管理页尺寸）
    - `icon-128.png`（128×128，Chrome Web Store 商店详情页主图标）
  - 在 `packages/extension/public/manifest.json` 的 `icons` 对象补充 `"32": "icons/icon-32.png"`。

### 3.3 开源许可证

- 在仓库根目录新增 `LICENSE`，采用标准 MIT License（Copyright (c) 2026 Contributors）。

---

## 四、C1：全量 UI 极简收口、空会话引导与开发者模式

### 4.1 开发者模式状态模型（`developerMode`）

- 修改 [packages/extension/src/stores/settingsStore.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/stores/settingsStore.ts)：
  - `PersistedSettings` 接口新增 `developerMode: boolean`（默认值 `false`）。
  - `SettingsStoreState` 新增 `setDeveloperMode: (enabled: boolean) => void`。
  - `getDefaultSnapshot()` 默认写入 `developerMode: false`；`sanitizeSnapshot()` 与 `extractPersisted()` 正确兼容老版本未包含该字段的持久化快照，缺省安全回落为 `false`。

### 4.2 清除演示状态、假截屏兜底与预置模拟会话

- 修改 [packages/extension/src/stores/sessionStore.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/stores/sessionStore.ts)：
  - **彻底删除演示模块**：移除 `DemoRunStatus`、`MOCK_SCREENSHOT_SVG`、`activeRunCounter`、`pendingDemoPermissionResolver`、`demoSleep`、`demoStatus`、`runPageDemo`、`stopPageDemo`、`addMockScreenshotAttachment`、`resolveDemoPermissionDecision` 等全部演示代码路径。
  - **真实截屏失败收敛**：`capturePageAttachment()` 当 `chrome.tabs.captureVisibleTab` 不可用、处于 `chrome://` 等受限页面或捕获异常时，仅触发 `showToast('当前页面受限或暂不支持截屏，无法附加截图')` 并安全返回，不再回落塞入假 SVG 图片。
  - **纯净初始会话**：`createInitialSessions()` 改为返回 1 条干净的空白会话 `{ id: 'session-default', title: '新对话', updatedAt: now, messages: [] }`；`createNewSession()` 同步创建 `messages: []` 的干净空会话，不再自动插入模拟回复文本或提示「点击演示」。
  - **接口兼容性新增**：为配合空会话引导建议卡，暴露 `setPendingComposerPrefill`（已存在，供点击建议词填充输入框复用）并清除第 1000 行 `'请先在配置中心启用 Navigator 模型'` 文案，统一替换为 `'请先在配置中心启用主模型'`。

### 4.3 侧边栏与配置中心界面极简化改造

- **[SidepanelApp.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/sidepanel/SidepanelApp.tsx)**：
  - 移除「运行页面交互演示」绿色/蓝色行动条及 `isDemoBusy` 判断；保留克制的当前标签页上下文状态条（展示当前域名与「受限页」徽标，无演示按钮，不遮挡消息流空间）。
  - 仅当 `developerMode === true` 时才渲染 `<EngineToolsDrawer />`；并监听 `developerMode` 变为 `false` 时自动执行 `setToolsDrawerOpen(false)` 收起抽屉。
- **[SidepanelHeader.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/sidepanel/components/SidepanelHeader.tsx)**：
  - 仅当 `developerMode === true` 时显示扳手图标 `<Wrench />`（「工具调试台」按钮）；默认普通用户视角下彻底隐藏，头部仅保留紧凑的 MCP 连通状态胶囊、摘要压缩、快捷配置、会话历史、新建会话、主题切换与设置按钮。
  - 依据 `bridgeRuntime.nativePermissionGranted` 优化 MCP 胶囊状态文案：未授予系统原生通信权限时克制显示 `MCP 未启用`，避免显示误导性的报错红点。
- **[MessageTimeline.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/sidepanel/components/MessageTimeline.tsx)**：
  - 当 `messages.length === 0` 时，渲染遵循 Material Design 3 Surface 分层的**极简空会话欢迎引导视图**：
    - 展示原创几何图标、当前生效主模型名称及服务商、以及简明任务能力概述；
    - 当当前主模型服务商缺少凭据（如未填写 API Key 或未授权本地桥接）时，展示温和提醒卡片并提供直达 **「前往配置模型」**（`onOpenOptions`）按钮；
    - 提供 3 条常见网页任务快捷建议芯片（点击后通过回调填入输入框或聚焦输入栏，不擅自直接扣费发出请求）。
- **[SecurityTab.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/options/tabs/SecurityTab.tsx)**：
  - 修改第 446 行白名单空态文案：删除「可在侧边栏运行演示审批时点击“本站始终允许”写入」，改为真实交互描述：「当前暂无永久放行站点，执行网页操作申请授权时可选择“本站始终允许”。」
  - 页面底部新增独立 MD3 开关卡片 **「开发者模式」**（默认关闭，使用 `M3Switch` 绑定 `developerMode` 与 `setDeveloperMode`），提示开启后将在侧边栏顶栏显示工具调试台入口，文案简练无说教副标题与内部代号。

### 4.4 跨文件残留术语与占位值全面审计清理

| 目标文件 | 现状问题 | 阶段 6 收官处理 |
| :--- | :--- | :--- |
| [packages/extension/src/blocked/BlockedApp.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/blocked/BlockedApp.tsx) | 第 16 行默认占位 `'bank.example.com'`；第 91 行 `openExtensionOptionsPage` 未直达安全页 | 默认域回退改为 `'未指定受限页面'`（非域名占位提示）；按钮改为 `() => openExtensionOptionsPage('security')` |
| [packages/extension/src/engine/tools/perceptionTools.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/engine/tools/perceptionTools.ts) | 第 119 行返回内部标识 `'small_fast 语义匹配'` | 改为自然中文 `'快速定位语义匹配'` |
| [packages/shared/src/defaults.ts](file:///F:/dev/gemini%20for%20chrome/packages/shared/src/defaults.ts) | `DEFAULT_SHORTCUTS` 带假历史 `runCount: 12/7/4`；`DEFAULT_MCP_SERVERS` 硬编码本机盘符 `F:/workspace` | 将预置快捷键 `runCount` 归零；将示例路径改为通用跨平台示例 `/path/to/workspace` |
| [packages/shared/src/types/provider.ts](file:///F:/dev/gemini%20for%20chrome/packages/shared/src/types/provider.ts) | 第 88 行存在内部设计代号注释 `// S2 场景 Profile 方案` | 清理为 `// 智能体运行方案（Profile）配置` |

---

## 五、D1：`nativeMessaging` 可选权限闭环、开源文档与 CWS 打包管线

### 5.1 Manifest 最小权限收敛

- 修改 [packages/extension/public/manifest.json](file:///F:/dev/gemini%20for%20chrome/packages/extension/public/manifest.json)：
  - 从 `permissions` 数组中移除 `"nativeMessaging"`，保留 11 项浏览器核心自动化权限（`sidePanel`, `storage`, `activeTab`, `tabs`, `tabGroups`, `scripting`, `alarms`, `notifications`, `offscreen`, `debugger`, `webNavigation`）。
  - 新增顶级字段 `"optional_permissions": ["nativeMessaging"]`。

### 5.2 后台权限守卫与运行时动态监听闭环

- **共享运行态契约**：在 [packages/shared/src/types/bridge.ts](file:///F:/dev/gemini%20for%20chrome/packages/shared/src/types/bridge.ts) 的 `BridgeRuntimeState` 中新增 `nativePermissionGranted?: boolean`。
- **`NativeBridgeClient` 改造**（[packages/extension/src/background/nativeBridgeClient.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/background/nativeBridgeClient.ts)）：
  - 构造依赖新增 `hasNativePermission?: () => Promise<boolean>`，默认调用 `chrome.permissions?.contains({ permissions: ['nativeMessaging'] })`（若测试桩或运行时无此 API 则回退检查 `chrome.runtime?.connectNative` 可用性）。
  - 初始化 `createDisconnectedBridgeState` 正确承载 `nativePermissionGranted` 字段（未授权限时为 `false`，且**不设置误导性 `lastError`**）。
  - 新增 `async syncPermissionAndConnect(shouldConnect: boolean): Promise<BridgeRuntimeState>`：
    - 当权限未授予（`false`）时：确保断开现有 Port、清空定时器（**严禁触发指数退避重连循环或无权限调用 `connectNative` 抛错**）、更新状态 `nativePermissionGranted: false, nativeMessagingReady: false, wsListening: false` 并向前端广播。
    - 当权限已授予（`true`）时：更新 `nativePermissionGranted: true`，若 `shouldConnect` 为真则调用 `connect()` 建立宿主通信。
  - `pingCli()`、`startCliRun()`、`pingExternalMcp()`、`listExternalMcpTools()` 与 `reconnect()` 在连接前先校验权限，未获权限时直接返回清晰可引导的提示（`未授予本地通信权限（nativeMessaging），请先在配置中心授权启用。`），绝不触发浏览器底层异常。
- **`Service Worker` 权限事件顶层订阅**（[packages/extension/src/background/service-worker.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/background/service-worker.ts)）：
  - 顶层同步注册 `chrome.permissions?.onAdded?.addListener` 与 `chrome.permissions?.onRemoved?.addListener`：
    - 当 `event.permissions?.includes('nativeMessaging')` 被授予时，立即调用 `nativeBridgeClient.syncPermissionAndConnect(true)` 自动建立宿主握手并广播状态。
    - 当权限被撤销时，立即调用 `nativeBridgeClient.syncPermissionAndConnect(false)` 安全释放连接、中止挂起 CLI 任务并广播最新状态。
  - `initBackgroundEngine()`、`ensureBridgeConnectOnce()` 改为异步安全调用 `syncPermissionAndConnect(true)`，仅在已授权时发起宿主连接。

### 5.3 前端用户手势授权引导

- **`chrome.ts` 权限封装**（[packages/extension/src/lib/chrome.ts](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/lib/chrome.ts)）：
  - `getDefaultBridgeRuntimeState()` 默认补充 `nativePermissionGranted: false`。
  - 新增 `hasNativeMessagingPermission(): Promise<boolean>`（封装 `chrome.permissions.contains`）。
  - 新增 `requestNativeMessagingPermission(): Promise<{ ok: boolean; granted: boolean; error?: string }>`（严格由用户显式点击事件调用 `chrome.permissions.request({ permissions: ['nativeMessaging'] })`，非扩展环境给出友好模拟或提示降级）。
- **`McpTab.tsx` 与 `ModelsTab.tsx` 授权引导卡**：
  - 在 [McpTab.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/options/tabs/McpTab.tsx) 顶部「Chrome 本地 MCP Server」卡片及 [ModelsTab.tsx](file:///F:/dev/gemini%20for%20chrome/packages/extension/src/options/tabs/ModelsTab.tsx) `local-gemini-cli` 详情页中：
    - 当 `hasChromeRuntime()` 为真且 `!bridgeRuntime.nativePermissionGranted` 时，展示柔和 MD3 Surface 引导栏，说明「连接本地 Gemini CLI 与外部 MCP 服务需一次性授予本机进程通信权限」，提供 **「授予本机通信权限」** 按钮；
    - 用户点击按钮通过 Chrome 原生授权确认后，自动调用 `reconnectBridge()` 刷新状态并弹出结果反馈；若用户拒绝，保留提示不打断纯云端 API 功能使用。

### 5.4 开源文档与 CWS 合规提审材料

1. **根目录 `README.md`**（中文主文档 + 末尾英文 Quick Start 速览）：
   - 项目定位、非官方开源声明与 MIT 协议说明；
   - 核心特性全景（多模型原生接入、浏览器 23 工具与 Tab Group 隔离、本地安全网关与审批、本地双向 MCP 桥接与免 Key Gemini CLI、工作流录制/快捷指令/定时任务/GIF 导出/语音听写）；
   - 双通道构建说明（`pnpm build` 商店纯净版 vs `pnpm build:experimental` 自托管实验版）与 Chrome 加载步骤；
   - `packages/mcp-bridge` 本地宿主安装及配对流程；
   - 目录结构与开发测试命令（`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm package:cws`）。
2. **根目录 `PRIVACY.md`**（中英双语 Chrome Web Store Privacy Policy）：
   - 明确声明：零开发者遥测/埋点服务器、API Key 与历史对话仅保存在本地 `chrome.storage.local`；
   - 仅当用户主动发起推理时，当前任务必需的页面无障碍文本与采样截图才通过直连 HTTPS 请求发送至用户自行选定并配置的服务商端点；
   - 敏感受密码框/令牌字段本地脱敏机制与高危域名拦截保护；
   - 可选 `nativeMessaging` 权限仅用于本地回环 `127.0.0.1` 进程通信。
3. **商店提审手册 `docs/chrome-web-store-submission.md`**：
   - Single Purpose 单用途英文与中文描述文案（可直接填入 CWS Dashboard）；
   - `manifest.json` 全部 **11 项必选权限** + **1 项可选权限（`nativeMessaging`）** + **`<all_urls>` 主机权限** 逐条对应的 CWS 审核英文合理性说明及中文对照；
   - Remote Code（无远程代码执行）合规声明与答辩要点；
   - 针对 `<all_urls>` + `debugger` 人工深审的演示步骤脚本与提审前自检 Checklist。
4. **CWS 商店 ZIP 自动打包脚本 `scripts/package-cws.mjs`**：
   - 零外部依赖实现（优先调用 PowerShell `Compress-Archive` 或纯 Node 标准库 zlib Store/Deflate ZIP 归档器生成跨平台标准 `.zip` 归档，保证 Windows / macOS / Linux 下均可用且 0 新增 `devDependencies`）；
   - 执行流水线：`pnpm -r typecheck` → 运行纯净版构建 `pnpm build` → 执行 `dist/` 静态规范终审（校验 `manifest.json` 无 `nativeMessaging` 必选权限、无 `gemini.google.com` 自动化字符串、无 `MOCK_SCREENSHOT_SVG`、无 `dist/content/*.js` 顶层 ESM、无 `.map` / 临时调试文件、必要 HTML 与 4 档 icon 文件存在） → 产出 `release/<ext-slug>-v<version>-cws.zip`。
   - 根目录 [package.json](../package.json) 新增 `"package:cws": "node scripts/package-cws.mjs"`；[.gitignore](../.gitignore) 新增 `release/` 防止压缩包入库。
5. **更新 `ROADMAP.md`**：将阶段 6 状态由「下一阶段」更新为「已完成」并补充阶段 6 收官交付说明。

---

## 六、阶段 6 并行模块拆分与零文件重叠分工

在下一阶段（用户确认名称与本设计文档后），主会话按模块边界派发 2 个无文件重叠的子代理并行开发，并在主会话独立统筹公共资产与合规文档：

### 6.1 主会话直管文件（不跨代理碰撞）
- `packages/shared/src/types/{bridge,provider}.ts`、`packages/shared/src/defaults.ts`
- `packages/extension/public/manifest.json`、`packages/extension/public/icons/icon-{16,32,48,128}.png`
- `packages/extension/{vite.config.ts,vite.config.sw.ts,vitest.config.ts,sidepanel.html,options.html,pairing.html,blocked.html,gif_viewer.html}`
- 根目录 `package.json`、`.gitignore`、`LICENSE`、`README.md`、`PRIVACY.md`、`ROADMAP.md`、`docs/chrome-web-store-submission.md`、`scripts/{build-experimental.mjs,package-cws.mjs}`

### 6.2 Part A — 派发至 `llm-agent` 原模块线程（worktree）
- **职责范围**：`optional_permissions` 后台权限闭环 + 实验性 `gemini.google.com` 网页桥接 + 引擎术语清扫 + 对应单元测试。
- **独占修改文件清单**：
  - `packages/extension/src/vite-env.d.ts`
  - `packages/extension/src/lib/featureFlags.ts`
  - `packages/extension/src/llm/providers/geminiWebBridgeProvider.ts`
  - `packages/extension/src/llm/providerHub.ts`
  - `packages/extension/src/background/nativeBridgeClient.ts`
  - `packages/extension/src/background/service-worker.ts`
  - `packages/extension/src/engine/tools/perceptionTools.ts`
  - `packages/extension/src/background/__tests__/nativeBridgeClient.test.ts`、`packages/extension/src/llm/__tests__/providers.test.ts` 等测试文件

### 6.3 Part B — 派发至 `extension-ui` 原模块线程（worktree）
- **职责范围**：UI 极简收口、空会话引导、开发者模式、按需权限授权按钮交互、原创几何 Logo + 对应单元测试。
- **独占修改文件清单**：
  - `packages/extension/src/components/GeminiLogo.tsx`
  - `packages/extension/src/lib/chrome.ts`
  - `packages/extension/src/stores/settingsStore.ts`
  - `packages/extension/src/stores/sessionStore.ts`
  - `packages/extension/src/sidepanel/SidepanelApp.tsx`
  - `packages/extension/src/sidepanel/components/SidepanelHeader.tsx`
  - `packages/extension/src/sidepanel/components/MessageTimeline.tsx`
  - `packages/extension/src/options/tabs/ModelsTab.tsx`
  - `packages/extension/src/options/tabs/McpTab.tsx`
  - `packages/extension/src/options/tabs/SecurityTab.tsx`
  - `packages/extension/src/blocked/BlockedApp.tsx`
  - `packages/extension/src/stores/__tests__/settingsStore.test.ts` 等 UI/Store 单测文件

---

## 七、验收标准与上架前净室终审清单

全部实现并合入 `main` 后，主会话必须完成以下实测验证方可申报阶段 6 完工：

1. **全量类型检查与单元测试**：
   - `pnpm -r typecheck`：3 个工作区包全部 0 错误。
   - `pnpm test`：全量单测通过（0 失败、0 跳过），且新增测试完整覆盖：
     - `nativeMessaging` 未授权不崩溃、不死循环重连，动态授权后自动拉起宿主；
     - 实验网页桥接 `geminiWebBridgeProvider` 请求与错误边界单测；
     - `developerMode` 持久化迁移与纯净版 `gemini-web-experimental` 过滤；
     - 空会话初始态与受限页截屏不注入假 SVG 单测。
2. **双通道构建与上架打包实测**：
   - `pnpm build`（纯净商店版）与 `pnpm build:experimental`（自托管实验版）均完整构建通过；
   - `pnpm package:cws` 校验 `dist/` 产物并生成可上传 Chrome Web Store Developer Dashboard 的 `.zip` 归档，验证压缩包内包含全部必需 HTML/JS/CSS/Icon 与合规 `manifest.json`。
3. **静态规范与净室安全终审**：
   - Pure Store Build `packages/extension/dist/` 中：
     - `manifest.json` 确认 `nativeMessaging` 仅位于 `optional_permissions`，`icons` 包含 `16 / 32 / 48 / 128`；
     - **0 处** `gemini.google.com` 网页桥接自动化代码或选择器；
     - **0 处** `MOCK_SCREENSHOT_SVG` 或演示按钮；
     - `dist/content/*.js` 保持纯 IIFE 打包，**0 处** 顶层 ESM `import` / `export`。
   - 全仓源码 `src/` 扫描：
     - **0 处** `TODO` / `FIXME` / 截断占位符；
     - **0 处** `linear-gradient` 与禁用紫色色值；
     - **0 处** 界面可见的 `S1` / `S2` / `阶段 X` / `small_fast` / `Navigator` / `bank.example.com` 等研发期痕迹。
   - Git 追踪审计：`git status` 与归档目录核对确认 `Claude 1.0.109.zip`、`preview/`、`dist/`、`release/` 与任何临时调试脚本均未进入版本库。
