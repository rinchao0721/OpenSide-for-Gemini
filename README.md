# OpenSide for Gemini

English | [简体中文](README.zh-CN.md)

An open-source Chrome side panel agent. It drives web pages with an LLM right from the side panel, and can optionally hand the browser to external agents such as Gemini CLI or your IDE through a local MCP bridge.

MIT licensed. An independent project, not affiliated with or endorsed by Google.

## Features

- **Multiple providers**: Google AI Studio, Vertex AI, OpenAI-compatible and Anthropic-compatible APIs, plus a local Gemini CLI that needs no API key. One main model handles everything by default.
- **Web automation**: read page structure, click, type, fill forms, navigate, manage tabs, take screenshots. Tabs used by a task are placed in their own tab group; each group maps to one chat, and chats are saved locally.
- **Safety**:
  - High-risk domains (banking, payments, password managers) and built-in browser pages are always blocked.
  - Sensitive actions require per-site approval.
  - Password and verification-code fields are masked before reading a page or taking a screenshot.
- **MCP bridge (optional)**: external clients can call the browser tools, with sensitive actions approved inside the extension; the side panel can also call MCP servers you configure locally. Connections require a pairing code, and the native messaging permission is only requested when needed.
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

### Local MCP bridge / Gemini CLI (optional)

```bash
pnpm --filter @gemini-chrome/mcp-bridge run install-host -- --extension-id <extension ID>
```

Then grant the permission under Settings → MCP Bridge and reconnect.

## Build commands

| Command | Description |
| :--- | :--- |
| `pnpm build` | Default build, used for store distribution |
| `pnpm build:experimental` | Also enables the experimental web chat bridge (reuses a signed-in gemini.google.com tab); local use only |
| `pnpm package:cws` | Builds, runs compliance checks, and writes the store upload package to `release/` |
| `pnpm typecheck` / `pnpm test` | Type checking / unit tests |

## Layout

```text
packages/
  shared/      shared types, presets, and defaults
  extension/   Chrome extension (side panel, settings, background, content scripts)
  mcp-bridge/  local host: native messaging, WebSocket bridge, MCP server
scripts/       experimental build and store packaging scripts
docs/          store submission notes
PRIVACY.md     privacy policy (English and Chinese)
```
