# OpenSide for Gemini

[English](README.md) | 简体中文

开源的 Chrome 侧边栏智能体：在侧边栏里用大模型直接操作网页。

MIT 协议，独立开源项目，非 Google 官方产品。

## 功能

- **多模型接入**：Google AI Studio、Vertex AI、OpenAI 兼容、Anthropic 兼容接口。默认一个主模型负责全部推理。
- **网页自动化**：读取页面结构、点击、输入、填表、导航、管理标签页、截图。任务所在的标签页自动归入一个标签组，每个组对应一个会话，会话保存在本地。
- **安全防线**：
  - 网银、支付、密码管理器等高危域名和浏览器内置页面始终拦截；
  - 敏感操作逐站点审批；
  - 读取页面和截图前自动遮挡密码、验证码等敏感输入框。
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

## 构建命令

| 命令 | 说明 |
| :--- | :--- |
| `pnpm build` | 默认本地构建（包含实验性网页对话桥接，便于本地加载调试） |
| `pnpm build:experimental` | 显式启用实验性网页对话桥接（`EXPERIMENTAL_WEB_BRIDGE=1`） |
| `pnpm package:cws` | 以纯净模式（`EXPERIMENTAL_WEB_BRIDGE=0`）构建、执行商店合规审计，并在 `release/` 生成上传压缩包 |
| `pnpm typecheck` / `pnpm test` | 类型检查 / 单元测试 |

## 目录

```text
packages/
  shared/      共享类型、预设与默认配置
  extension/   Chrome 扩展（侧边栏、设置页、后台、内容脚本）
scripts/       实验版构建与商店打包脚本
docs/          商店提交说明
PRIVACY.md     隐私政策（中英）
```
