# 阶段 5：高级自动化与工作流闭环设计规划

> 本文档依据项目工程规范 [AGENTS.md](../AGENTS.md) 与总路线图 [ROADMAP.md](../ROADMAP.md) 制定，待用户审阅确认后分两部分（Part A 后台引擎与编码器 / Part B 前端交互与视图）并行实施。

---

## 一、已确认核心技术选型（A3 + B1 + C3 + D1）

1. **A3 · 定时任务双执行模式（`silent` / `notify_only`）**：
   - 每个定时任务支持独立选择「后台静默执行（`silent`）」或「仅到点系统提醒（`notify_only`）」，由 `chrome.alarms` 在 Service Worker 中持久调度。
   - 静默执行完成后写回真实执行状态、摘要与时间戳，并按需通过 Offscreen 播放提示音及发送系统通知；到点提醒模式弹出 Chrome 通知，点击通知唤起侧边栏并预填提示词待人工确认执行。
2. **B1 · 零依赖纯 TypeScript GIF89a 编码与查看器（`gif_creator` + `gif_viewer.html`）**：
   - 严格保持 `packages/extension` 零新增外部 npm 依赖，在 Offscreen 文档内基于 `createImageBitmap` + `<canvas>` 与纯 TypeScript `GIF89a + LZW` 编码器生成标准 `.gif` 文件。
   - 编码产物持久化至 `chrome.storage.local` 专用键（最多保留最近 3 份自动淘汰防配额溢出），并拉起 `gif_viewer.html?id=...` 独立页面提供预览与一键下载。
3. **C3 · 混合双轨 Record workflow（结构化步骤 + 语义提示词）**：
   - 录制页面交互事件与跨页跳转并强制脱敏密码、令牌等敏感字段，生成 `RecordedWorkflowStep[]` 结构化动作序列并自动编译可读工作流提示词模板，经编辑弹窗确认保存为 `ShortcutItem`。
   - 触发回放时兼顾结构化步骤提示（引导 Agent 优先使用 `browser_batch` 批量容错执行）与语义自愈能力。
4. **D1 · 本地提交与推送节奏**：
   - 阶段 4 本地提交暂不推送远程，待阶段 5 全部验收通过后统一展示完整提交日志，经用户确认后再执行 `git push`。

---

## 二、共享类型契约扩展（`packages/shared`）

### 2.1 `packages/shared/src/types/security.ts`

- **新增 `RecordedWorkflowStep`**：
  ```ts
  export type RecordedWorkflowStepType =
    | 'click'
    | 'input'
    | 'keypress'
    | 'submit'
    | 'navigate';

  export interface RecordedWorkflowStep {
    type: RecordedWorkflowStepType;
    timestamp: number;
    url?: string;
    selector?: string;
    label?: string;
    role?: string;
    value?: string;
    key?: string;
    redacted?: boolean;
  }
  ```
- **扩展 `ShortcutItem`**：
  - 新增可选字段：`recordedSteps?: RecordedWorkflowStep[];` 与 `updatedAt?: number;`。
- **扩展 `ScheduledTaskItem`**：
  - 保留既有 `id`、`title`、`cronLabel`、`prompt`、`enabled`、`lastRunAt`，新增结构化调度与状态字段：
    - `scheduleType?: 'interval' | 'daily' | 'weekly'`
    - `intervalMinutes?: number`（运行时统一钳制为 `>= 1`）
    - `timeOfDay?: string`（本地时间 `HH:mm`）
    - `weekdays?: number[]`（`0` 为周日，`6` 为周六）
    - `executionMode?: 'silent' | 'notify_only'`
    - `playSound?: boolean`
    - `lastRunStatus?: 'ok' | 'error' | 'notified'`
    - `lastRunSummary?: string`
    - `lastRunTimestamp?: number`
- **新增 `GifExportRecord`**：
  ```ts
  export interface GifExportRecord {
    id: string;
    createdAt: number;
    width: number;
    height: number;
    frameCount: number;
    durationMs: number;
    byteSize: number;
    dataUrl: string;
  }
  ```

### 2.2 `packages/shared/src/types/messages.ts`

在 `ExtensionRuntimeMessage` 联合类型中新增内部运行时消息协议（延续现有 `Service Worker <-> Sidepanel / Options / Content / Offscreen` 路由结构）：

- Offscreen 媒体与 GIF：
  - `OFFSCREEN_PLAY_AUDIO`（播放预设提示音 `tone?: 'chime' | 'complete' | 'alert'`）
  - `OFFSCREEN_ENCODE_GIF`（传输 `RecordedGifFrame[]`、延迟/最大宽度等参数，返回 `GifExportRecord`）
  - `GIF_EXPORT_OPEN`（触发最近录制会话 GIF 编码并打开 `gif_viewer.html?id=...`）
- Record workflow 录制闭环：
  - `WORKFLOW_RECORD_START` / `WORKFLOW_RECORD_STOP` / `WORKFLOW_RECORD_GET_STATUS`
  - `WORKFLOW_RECORD_STEP_CAPTURED`（Content Script 上报单条脱敏步骤）
  - `WORKFLOW_RECORD_STATE_BROADCAST`（向 Sidepanel / Options 广播录制状态、当前步骤数与已停止序列）
- 定时任务与提示音联动：
  - `SCHEDULED_TASKS_SYNC`（配置变化后同步闹钟）
  - `SCHEDULED_TASK_RUN_NOW`（手动立即执行一次以验证调度逻辑）
  - `SCHEDULED_TASK_PREFILL`（点击 `notify_only` 通知后唤醒 Sidepanel 预填任务提示词）
  - `TEST_NOTIFICATION_SOUND`（配置页试听提示音）

### 2.3 向后兼容迁移（`packages/shared/src/defaults.ts` & `settingsStore.ts`）

- 更新 `DEFAULT_SCHEDULED_TASKS` 补充 `scheduleType: 'daily'`、`timeOfDay: '09:00'`、`executionMode: 'silent'`、`playSound: true`。
- 在 `sanitizeSnapshot` 中对历史 `ScheduledTaskItem` 缺失的新字段做平滑兜底（默认 `daily` / `'09:00'` / `'silent'` / `playSound: false`），并校验 `intervalMinutes >= 1`、`HH:mm` 格式与 `weekdays` 范围（0–6）。

---

## 三、五大功能模块设计与 MV3 关键边界

### 3.1 Shortcuts 完整管理与 `/` 双轨触发
- **管理界面（`SecurityTab.tsx`）**：
  - 支持快捷指令的**新建、编辑、删除、启停开关**，使用现有 `M3Dialog` / `M3Switch` 组件。
  - 表单包含：`/command`（自动规范化前导 `/`）、标题、执行提示词、可选绑定域名 `boundDomain`、以及只读可清理的 `recordedSteps` 步骤预览卡片。
- **输入框触发（`ComposerBar.tsx`）**：
  - 输入 `/` 或 `/关键字` 时实时过滤已启用 Shortcut 列表，清晰标注 `boundDomain`（匹配当前站点优先高亮）与「含 N 个录制步骤」标识。
  - 点击或选择后默认直接填充/可选一键触发：触发时校验当前活动标签页域名与 `boundDomain` 是否匹配（不匹配时弹出清晰中文提示，不强行覆盖用户输入），同步递增该 Shortcut 的 `runCount`。
  - **C3 混合双轨组织策略**：当 Shortcut 附带 `recordedSteps` 时，按约定格式将「结构化动作参考序列（建议优先调用 `browser_batch` 批量容错执行）」与用户可编辑提示词共同拼装注入本轮对话或触发执行，减少大模型首轮试探次数。
- **内置引擎同步**：`metaTools.ts` 中的 `shortcuts_execute` 返回值同步附带 `recordedSteps`，供自主调用场景复用。

### 3.2 Record workflow 混合双轨操作录制（C3）
- **Content Script 采集器（`packages/extension/src/content/workflow-recorder.ts`）**：
  - 挂入既有 IIFE 入口 `visual-indicator.ts`（复用意图隔离与 Shadow DOM 宿主，不新增 `vite.config` 独立构建目标，确保 `dist/content/*.js` 保持零顶层 ESM IIFE）。
  - 监听并过滤 Shadow DOM 内部扩展元素自身点击；捕获：
    - `click`：提取相对稳健的 `selector`（`id` / `[data-testid]` / `[aria-label]` / 语义路径）、可读 `label`、ARIA `role`；
    - `input` / `change`：基于同目标元素 450ms 防抖合并输入，避免每个按键产生一条垃圾步骤；
    - `keydown`：捕获功能键提交（如 `Enter`）为 `keypress`；
    - `submit`：记录表单提交事件；
  - **严格脱敏红线（与 `AGENTS.md` 安全网关对齐）**：对 `<input type="password">`、`autocomplete` 含 `cc-*` / `one-time-code`、以及 `name`/`id`/`aria-label`/`placeholder` 匹配 `password|passwd|token|secret|apikey|api_key|otp|cvv|card` 的字段，强制标记 `redacted: true` 且将 `value` 置为 `***[已脱敏]`，严禁明文离开页面。
- **Service Worker 录制状态机（`packages/extension/src/background/workflowRecorderManager.ts`）**：
  - 启动录制前调用 `checkUrlAccess` 与 `isRestrictedBrowserUrl` 校验当前标签页，受限协议页与高危黑名单域名直接拒绝录制并提示原因。
  - 通过 `chrome.tabs.onUpdated` 监听被录制标签页 URL 变更与加载完成，自动记录 `navigate` 步骤并向新页面补发/激活录制状态，保证跨页登录或跳转流程不断链。
  - 停止录制后返回完整 `RecordedWorkflowStep[]`，通过纯函数 `compileWorkflowStepsToPrompt(steps)` 编译生成结构化中文工作流提示词模板，通知侧边栏或配置页弹出预填保存对话框（可编辑命令名、标题、绑定域名及提示词后存入 `shortcuts`）。

### 3.3 `chrome.alarms` 定时任务调度与提示音（A3）
- **调度管理器（`packages/extension/src/background/schedulerManager.ts`）**：
  - **MV3 保活与首拍捕获硬约束**：在 `service-worker.ts` 顶层同步注册 `chrome.alarms.onAlarm` 与 `chrome.notifications.onClicked` 监听，防止 Service Worker 休眠唤醒丢事件；在 `onInstalled` / `onStartup` / 存储变更及 `SCHEDULED_TASKS_SYNC` 时调用 `syncAllAlarms()` 重建闹钟。
  - **精确时间计算纯函数 `computeNextScheduledTime(task, nowMs)`**：
    - `interval`：转换 `Math.max(1, intervalMinutes ?? 60)` 为 `chrome.alarms.create(name, { periodInMinutes })`；
    - `daily`：解析本地 `HH:mm`，若当天时刻已过则顺延至次日同时刻，通过 `{ when }` 创建单次闹钟，每次触发后再滚动安排下一次（避免跨天/休眠漂移）；
    - `weekly`：结合 `weekdays`（默认 `[1,2,3,4,5]` 或全周）计算最近一个未来触发时刻并通过 `{ when }` 调度。
- **双模式执行策略**：
  - **后台静默执行（`silent`）**：
    - 在无人工弹窗环境下新建受控非激活标签页（并加入受管 Tab Group），通过读取 `chrome.storage.local` 的 `gemini_chrome_settings_v1` 加载用户当前 Active Profile 与有效服务商；
    - 调用 `runAgentLoop`（注入 `autoApprove` 与硬拦截黑名单检查，遇到 `update_plan` 或 `PERMISSION_REQUIRED` 等需交互阻断点时安全跳过/按禁止敏感写入策略安全中止并如实记录原因）；
    - **无 Port CLI 直连适配**：在 `geminiCliProvider.ts` 增加可控注入或检测逻辑，当运行在 Service Worker 上下文（不存在 sidepanel -> SW Port）时，允许直接通过 `nativeBridgeClient.startCliRun` / `abortCliRun` 流式执行 `local-gemini-cli`，使免 Key 本地 CLI 同样支持定时任务后台执行；
    - 执行结束后更新该任务的 `lastRunAt`、`lastRunStatus`、`lastRunSummary`、`lastRunTimestamp` 回写持久化配置。
  - **仅到点提醒（`notify_only`）**：
    - 创建 Chrome 系统通知（图标指向 `icons/icon-128.png`），写入待处理预填映射；用户点击通知后打开侧边栏并投递 `SCHEDULED_TASK_PREFILL`，预填充或启动任务。
- **纯 Web Audio 提示音（`packages/extension/src/offscreen/soundPlayer.ts`）**：
  - 在 Offscreen 文档内利用 `AudioContext` 合成温和双音阶 M3 风格提示音（零外部 `.mp3`/`.wav` 资源文件），由 `offscreenManager` 确保 Offscreen 就绪后响应 `OFFSCREEN_PLAY_AUDIO`；若用户手势策略限制导致音频上下文挂起，安全捕获降级不影响系统通知弹出。

### 3.4 零依赖纯 TS GIF89a 编码与 `gif_viewer.html`（B1）
- **纯 TS GIF89a 编码器（`packages/extension/src/offscreen/gifEncoder.ts`）**：
  - 不依赖外部库，输入多帧 `ImageData` / RGBA 像素与延迟（`delayCs`）：
    - 构建规范 256 色调色板（6×6×6 Web-Safe 216 立方体 + 40 级灰度梯度的确定性调色表，规避复杂动态八叉树退化且支持任意帧统一全局调色表或单帧映射，保证画质稳定与编码高速）；
    - 实现标准可变位宽 LZW 压缩（初始 code size 8，自动处理 Clear Code `256`、EOI `257`、12-bit 表满自动重置 `4096` 与子块 255 字节封包）；
    - 输出规范 `GIF89a` 文件头、Logical Screen Descriptor、`NETSCAPE2.0` 无限循环扩展块、每帧 `Graphic Control Extension`（处置法 + 帧延迟）与 Image Descriptor + Trailer `0x3B`。
- **Offscreen 转码与缓存（`offscreen.ts` & `gifRecorder.ts`）**：
  - `gifRecorder.ts` 支持跨会话/最近一次录制帧提取；编码前通过 `createImageBitmap` + `HTMLCanvasElement` 按等比例缩放（默认最大宽度 `640px`）控制内存与存储体积，并根据前后帧时间戳间隔计算合理帧延迟（钳制在 `120ms – 1500ms`）。
  - 编码完成转为 `data:image/gif;base64,...` 写入 `chrome.storage.local` 的 `gemini_chrome_gif_exports_v1` 队列（最多保留最近 3 份，超出则淘汰最旧记录；单份超过 ~4 MB 提前降分辨率重试或返回友好超限错误），并打开 `chrome.runtime.getURL('gif_viewer.html?id=...')`。
- **独立查看器页面（`gif_viewer.html` & `src/gif-viewer/*`）**：
  - 在 `vite.config.ts` 新增 `gif_viewer: resolve(__dirname, 'gif_viewer.html')` 多页入口；`manifest.json` 的 `web_accessible_resources` 补充 `gif_viewer.html`。
  - 遵循 Material Design 3 浅/深主题（沿用 `settingsStore` 主题），展示 GIF 动态预览、尺寸/帧数/耗时/体积标签、历史最近 3 次导出切换、一键下载 `.gif` 文件与删除清理按钮。

### 3.5 Web Speech API 真实语音听写
- **语音识别封装（`packages/extension/src/lib/speechRecognition.ts`）**：
  - 检测 `window.SpeechRecognition ?? window.webkitSpeechRecognition`，开启 `lang: 'zh-CN'`、`interimResults: true`、`continuous: true`。
  - **交互闭环（`ComposerBar.tsx` + `sessionStore.ts`）**：
    - 移除原假实现中硬编码返回的 `'帮我读取当前页面主体内容并提取关键操作按钮'`；
    - 点击麦克风启动识别，实时将中间与最终识别文本安全拼接回写 Tiptap 编辑器；再次点击或语音自然结束时停止麦克风并保留光标焦点；
    - 当运行环境不支持 Web Speech API 或麦克风权限被拒绝（`not-allowed` / `service-not-allowed`）时，重置监听态并以 Toast / 中文指引清晰提示原因与排查方式。

---

## 四、架构分工与并行实施计划（零文件重叠）

待用户确认本方案后，按仓库约定复用固定模块子代理并行实施（主会话负责审核、集成与全量编译测试验收）：

| 子阶段 | 归属模块 / 线程 | 负责文件范围 | 核心交付与单测 |
| :--- | :--- | :--- | :--- |
| **Part A** | 引擎与后台通道 | `packages/shared/src/types/{security,messages}.ts`、`packages/shared/src/defaults.ts`、`packages/shared/src/index.ts`、`packages/extension/public/manifest.json`、`src/offscreen/{gifEncoder,soundPlayer,offscreen}.ts`、`src/engine/{gifRecorder,tools/metaTools}.ts`、`src/content/{workflow-recorder,visual-indicator}.ts`、`src/background/{workflowRecorderManager,schedulerManager,service-worker}.ts`、`src/llm/providers/geminiCliProvider.ts` | 纯 TS GIF89a 文件头/LZW 闭环校验单测、`computeNextScheduledTime`（`interval`/`daily`/`weekly`）单测、录制脱敏与提示词编译单测 |
| **Part B** | 前端状态与界面 | `packages/extension/gif_viewer.html`、`packages/extension/vite.config.ts`、`src/gif-viewer/*`、`src/lib/{chrome,speechRecognition}.ts`、`src/stores/{settingsStore,sessionStore}.ts`、`src/options/tabs/SecurityTab.tsx`、`src/sidepanel/components/ComposerBar.tsx`、`src/sidepanel/SidepanelApp.tsx` | `sanitizeSnapshot` 阶段 5 字段迁移单测、Shortcut CRUD 与域名校验单测、`/命令` 混合双轨提示词拼装与语音降级单测 |

---

## 五、交付验收标准

1. **编译与测试**：`pnpm -r typecheck` 全包 0 错误；`pnpm test` 全部通过且无跳过；`pnpm build` 产出完整扩展目录（含 `dist/gif_viewer.html` 与 4 目标构建产物）。
2. **MV3 与净室静态检查**：`dist/content/*.js` 无顶层 `import`/`export`；源码 0 `TODO`/`FIXME`、0 `linear-gradient`、0 禁用紫色、`packages/extension` 零新增外部库依赖；改造界面符合 [AGENTS.md](../AGENTS.md) 零内部代号与真实状态规范（同步清理 `SecurityTab.tsx` 旧排期占位提示）。
3. **本机联调清单**：待编码完成后提供 Chrome 实机操作验收指引，包括：`/command` 编辑与触发、`Record workflow` 跨页录制与密码脱敏保存、定时任务 `chrome.alarms` 触发（+ 提示音）、录制 GIF 并在 `gif_viewer.html` 下载、以及麦克风语音听写。
