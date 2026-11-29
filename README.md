# OpenSide for Gemini

English | [简体中文](README.zh-CN.md)

An open-source Chrome side panel agent. It drives web pages with an LLM right from the side panel.

MIT licensed. An independent project, not affiliated with or endorsed by Google.

## Features

- **Multiple providers**: Google AI Studio, Vertex AI, OpenAI-compatible and Anthropic-compatible APIs. One main model handles everything by default.
- **Web automation**: read page structure, click, type, fill forms, navigate, manage tabs, take screenshots. Tabs used by a task are placed in their own tab group; each group maps to one chat, and chats are saved locally.
- **Safety**:
  - High-risk domains (banking, payments, password managers) and built-in browser pages are always blocked.
  - Sensitive actions require per-site approval.
  - Password and verification-code fields are masked before reading a page or taking a screenshot.
- **Automation**: slash shortcuts, workflow recording, scheduled tasks, GIF replay of actions, voice dictation.
- **Interface**: English and Chinese, light and dark themes.

## Quick start

Requires Node.js 20+, pnpm (the repo pins `pnpm@12.14.0`), and Chrome 116+.

```bash
pnpm install
pnpm build
```

1. Open `chrome://extensions/` and turn on Developer mode.
2. Click "Load unpacked" and select `packages/extension/dist`.
3. Click the extension icon or press `Ctrl+E` (`Command+E` on macOS) to open the side panel.
4. Add your API key under Settings → Model Providers.

## Build commands

| Command | Description |
| :--- | :--- |
| `pnpm build` | Default local build (includes experimental web bridge for unpacked local development) |
| `pnpm build:experimental` | Explicit build with experimental web bridge (`EXPERIMENTAL_WEB_BRIDGE=1`) |
| `pnpm package:cws` | Builds clean store distribution (`EXPERIMENTAL_WEB_BRIDGE=0`), runs compliance checks, and writes the upload ZIP to `release/` |
| `pnpm typecheck` / `pnpm test` | Type checking / unit tests |

## Layout

```text
packages/
  shared/      shared types, presets, and defaults
  extension/   Chrome extension (side panel, settings, background, content scripts)
scripts/       experimental build and store packaging scripts
docs/          store submission notes
PRIVACY.md     privacy policy (English and Chinese)
```
