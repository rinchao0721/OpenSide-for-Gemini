# Gemini for Chrome 架构与分阶段工程基准

## 1. 总体定位（方案 C：双模混合架构）

本项目是一个面向 Chrome Manifest V3 的开源浏览器智能体扩展，核心采用 **“一套浏览器执行引擎，双端驱动”** 架构：
- **模式 A（侧边栏自主闭环）**：在 Chrome Sidepanel 内内置多轮 Agent 推理与工具调用循环，直连多种 Gemini 及兼容模型服务商。
- **模式 B/C（双向本地 MCP 桥接）**：通过 Native Messaging + 本地 WebSocket / MCP Server（`packages/mcp-bridge`），支持外部 Agent（Gemini CLI、Antigravity、IDE 客户端等）操控浏览器，同时也支持侧边栏直接复用本机已登录的 Gemini CLI 额度。

## 2. Monorepo 目录规划

```text
gemini-for-chrome/
├── docs/                        # 架构与规范文档
├── packages/
│   ├── shared/                  # 全工程统一 TypeScript 类型契约与默认预设
│   ├── extension/               # Chrome MV3 扩展本体（Sidepanel / Options / Pairing / SW / Content）
│   └── mcp-bridge/              # 本地 Native Messaging Host 与 MCP 双向桥接服务（阶段 4）
└── package.json
```

## 3. V1 视觉设计规范（Google Material Design 3 原生克制美学）

严格禁用蓝紫粉多色渐变、霓虹外发光与到处堆叠的 1px 描边，以 **色调明度分层（Tonal Surfaces）** 与唯一主交互色 **Google Blue** 保持浏览器原生质感：

| 语义角色 | Light 默认（Mist） | Dark 夜间（Midnight） | 用途 |
| :--- | :--- | :--- | :--- |
| 主画布背景 | `#FFFFFF` | `#131314` | 页面主体、聊天区底色 |
| 低层级容器 | `#F8FAFD` | `#191A1C` | 代码块、轻质详情区块 |
| 标准容器层 | `#F0F4F9` | `#1E1F20` | 用户气泡、输入胶囊、Chrome 顶栏、设置目录 |
| 高层级容器 | `#E9EEF6` | `#282A2C` | 选中态背景、次级标签胶囊 |
| 最高交互层 | `#DDE3EA` | `#333537` | 按钮悬停反馈 |
| 主文字 / 次文字 / 弱文字 | `#1F1F1F` / `#444746` / `#747775` | `#E3E3E3` / `#C4C7C5` / `#8E918F` | 正文、辅助说明、占位符 |
| 唯一品牌主色 | `#0B57D0` | `#A8C7FA` | 发送主按钮、激活态、焦点框 |
| Chrome 分组与指示边框 | `#1A73E8` | `#8AB4F8` | Tab Group 标识、页面单色蓝呼吸边光 |

## 4. S1 + S2 融合配置中心架构

- **S1（Cherry Studio 服务商目录 + Nanobrowser 角色路由 + Cline MCP 双视图）**：
  - `模型服务`：支持 `gemini-api`（AI Studio）、`vertex-ai`、`openai-compat`（中转/自定义）、`gemini-cli`、`gemini-web-experimental`，支持模型能力标签、拉取模型、端点拼接预览与连通性检测。
  - `Profile 与角色路由`：独立绑定 **Navigator（主对话执行）**、**Planner（任务规划）** 与 **`small_fast`（`find` 元素语义定位）**。
  - `MCP 桥接`：Chrome 对外暴露 MCP Server 状态与配置片段；外部 MCP Server 支持 **卡片视图 / `mcpServers.json` 编辑视图** 双向同步。
- **S2（Cline 风格 Profile 快捷切换）**：
  - 在 Sidepanel 底部模型胶囊与顶栏滑块抽屉中直接切换/复制场景 Profile，调整细粒度自动审批策略，不离开当前浏览网页。

## 5. 分阶段演进路线

- **阶段 0**：Monorepo 脚手架、核心类型契约、多目标 MV3 构建管线、Git 基线。
- **阶段 1**：完整 V1 + S1 + S2 Chrome 扩展 UI（Sidepanel / Options / Pairing / Blocked）、Shadow DOM 网页视觉指示器与 Service Worker 消息联动（内置可实机体验的 Mock 演示流）。
- **阶段 2**：CDP 浏览器自动化引擎（22+ 工具）、全站无障碍树提取、`chrome.tabGroups` 标签隔离、`offscreen.js` 20 秒保活与本地安全网关。
- **阶段 3**：Agent 多轮推理状态机与主力直连 Provider（`@google/genai`、OpenAI 兼容、Vertex AI、Flash 辅助 `find` 定位）。
- **阶段 4**：`packages/mcp-bridge` 本地 Native Messaging 宿主、双向 MCP Server/Client 与本地 Gemini CLI 桥接。
- **阶段 5**：Shortcuts、工作流录制（Record workflow）、定时任务（`chrome.alarms`）、GIF 录制导出与语音交互。
- **阶段 6**：实验性 `gemini.google.com` 网页桥接、AI Studio 向导打磨与开源合规发布。
