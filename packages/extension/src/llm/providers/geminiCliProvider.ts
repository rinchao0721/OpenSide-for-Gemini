import {
  BRIDGE_CLI_PORT_NAME,
  type BridgeCliPortRequest,
  type BridgeCliPortResponse,
  type BrowserToolName,
  type CliStreamChunkEvent,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmContentPart,
  type LlmStopReason,
  type LlmStreamEvent,
  type LlmToolCall,
  type LlmUsage,
  type ModelDescriptor,
  type ProviderConfig,
  type ProviderFetchModelsResult,
  type ProviderPingResult
} from '@gemini-chrome/shared';
import { inferModelCapabilities, LlmProviderError } from './shared';

export interface LocalCliBridgeAdapter {
  startCliRun: (
    req: {
      runId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
      cwd?: string;
    },
    onEvent: (event: CliStreamChunkEvent) => void
  ) => void;
  abortCliRun: (runId: string) => void;
  pingCli?: () => Promise<{
    installed: boolean;
    version?: string;
    latencyMs: number;
    error?: string;
  }>;
}

let registeredCliBridgeAdapter: LocalCliBridgeAdapter | null = null;

/**
 * 在 Service Worker 上下文注册本地 CLI 直连适配器，支持无外部 Port 时直接调用 nativeBridgeClient。
 */
export function registerLocalCliBridgeAdapter(
  adapter: LocalCliBridgeAdapter | null
): void {
  registeredCliBridgeAdapter = adapter;
}

const CLI_TOOL_BLOCK_RE = /```gemini_tool_call\s*([\s\S]*?)```/gi;
const CLI_TOOL_LANG = 'gemini_tool_call';

function isValidCliToolJson(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed) return false;
  try {
    const parsed = JSON.parse(trimmed) as { name?: unknown };
    return Boolean(
      parsed &&
        typeof parsed === 'object' &&
        typeof parsed.name === 'string' &&
        parsed.name.trim()
    );
  } catch {
    return false;
  }
}

function holdTrailingTicks(text: string): string {
  const match = text.match(/`{1,2}$/);
  return match ? text.slice(0, text.length - match[0].length) : text;
}

/**
 * 计算流式阶段可安全展示的前缀：遇到疑似或完整 ```gemini_tool_call 块时截断等待或隐藏合法工具 JSON，普通代码块实时透传。
 */
export function computeSafeStreamPrefix(rawText: string): string {
  let out = '';
  let cursor = 0;

  while (cursor < rawText.length) {
    const fenceStart = rawText.indexOf('```', cursor);
    if (fenceStart === -1) {
      out += holdTrailingTicks(rawText.slice(cursor));
      return out;
    }

    out += rawText.slice(cursor, fenceStart);

    const afterTicks = rawText.slice(fenceStart + 3);
    const trimmedHeader = afterTicks.replace(/^[ \t]+/, '');
    const lowerHeader = trimmedHeader.toLowerCase();

    if (
      lowerHeader.startsWith(CLI_TOOL_LANG) &&
      (trimmedHeader.length === CLI_TOOL_LANG.length ||
        /\s/.test(trimmedHeader[CLI_TOOL_LANG.length]))
    ) {
      const leadingSpaces = afterTicks.length - trimmedHeader.length;
      const bodyStart = fenceStart + 3 + leadingSpaces + CLI_TOOL_LANG.length;
      const closeIdx = rawText.indexOf('```', bodyStart);
      if (closeIdx === -1) {
        return out;
      }

      const body = rawText.slice(bodyStart, closeIdx);
      if (isValidCliToolJson(body)) {
        cursor = closeIdx + 3;
        continue;
      }

      out += rawText.slice(fenceStart, closeIdx + 3);
      cursor = closeIdx + 3;
      continue;
    }

    // 围栏头尚未出现换行，若仍可能是 gemini_tool_call 前缀则暂停输出等待后续分片
    const newlineIdx = afterTicks.indexOf('\n');
    if (newlineIdx === -1) {
      const headerCandidate = afterTicks.replace(/\r$/, '').trimStart().toLowerCase();
      if (headerCandidate === '' || CLI_TOOL_LANG.startsWith(headerCandidate)) {
        return out;
      }
      out += rawText.slice(fenceStart);
      return out;
    }

    const closeIdx = rawText.indexOf('```', fenceStart + 3);
    if (closeIdx === -1) {
      out += rawText.slice(fenceStart);
      return out;
    }

    out += rawText.slice(fenceStart, closeIdx + 3);
    cursor = closeIdx + 3;
  }

  return out;
}

const DEFAULT_CLI_MODELS: Array<{
  id: string;
  label: string;
  contextWindow?: number;
}> = [
  { id: 'gemini-3.5-flash', label: 'gemini-3.5-flash', contextWindow: 1000000 },
  {
    id: 'gemini-3.1-pro-preview',
    label: 'gemini-3.1-pro-preview',
    contextWindow: 1000000
  },
  { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro', contextWindow: 1000000 },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash', contextWindow: 1000000 }
];

export interface GeminiCliProviderDeps {
  portFactory?: () => chrome.runtime.Port;
  sendRuntimeMessage?: (message: unknown) => Promise<unknown>;
}

function defaultSendRuntimeMessage(message: unknown): Promise<unknown> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return Promise.reject(new Error('chrome.runtime.sendMessage 不可用'));
  }
  return chrome.runtime.sendMessage(message);
}

function formatToolsProtocol(req: LlmCompletionRequest): string {
  if (!req.tools || req.tools.length === 0) {
    return '';
  }

  const lines: string[] = [
    '## 可用浏览器与扩展工具协议',
    '当需要调用工具时，请输出如下格式的代码块（可按需输出一个或多个），并在输出工具调用块后立即停止输出、等待工具执行结果返回再继续回答：',
    '```gemini_tool_call',
    '{"name":"工具名","args":{}}',
    '```',
    '',
    '可用工具清单：'
  ];

  for (const tool of req.tools) {
    const paramNames = Object.keys(tool.inputSchema?.properties ?? {});
    const reqSet = new Set(tool.inputSchema?.required ?? []);
    const paramDesc =
      paramNames.length > 0
        ? `（参数: ${paramNames
            .map((k) => (reqSet.has(k) ? `${k}*` : k))
            .join(', ')}）`
        : '（无参数）';
    lines.push(`- ${tool.name}：${tool.description}${paramDesc}`);
  }

  return lines.join('\n');
}

/**
 * 将结构化对话消息与可用工具协议序列化为本地 Gemini CLI 所需的连续提示词与系统指令。
 */
export function buildCliPrompt(req: LlmCompletionRequest): {
  systemPrompt?: string;
  prompt: string;
} {
  const systemChunks: string[] = [];
  if (req.systemPrompt?.trim()) {
    systemChunks.push(req.systemPrompt.trim());
  }

  const historyLines: string[] = [];

  for (const msg of req.messages) {
    if (msg.role === 'system') {
      const sysText = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (sysText) {
        systemChunks.push(sysText);
      }
      continue;
    }

    const roleLabel =
      msg.role === 'user'
        ? '用户'
        : msg.role === 'assistant'
          ? '助手'
          : '工具执行结果';
    const partBlocks: string[] = [];

    for (const part of msg.parts) {
      if (part.type === 'text' && part.text.trim()) {
        partBlocks.push(part.text.trim());
      } else if (part.type === 'image') {
        partBlocks.push(`[附带图片 (${part.mimeType})，已由当前上下文感知]`);
      } else if (part.type === 'tool_call') {
        partBlocks.push(
          `\`\`\`gemini_tool_call\n${JSON.stringify({
            name: part.call.name,
            args: part.call.args ?? {}
          })}\n\`\`\``
        );
      } else if (part.type === 'tool_result') {
        const statusLabel = part.ok ? '成功' : '失败';
        const imageSuffix = part.imageBase64 ? ' [附带屏幕截图]' : '';
        partBlocks.push(
          `[${part.toolName} (${statusLabel})]: ${part.text || (part.ok ? 'ok' : 'error')}${imageSuffix}`
        );
      }
    }

    if (partBlocks.length > 0) {
      historyLines.push(`[${roleLabel}]\n${partBlocks.join('\n')}`);
    }
  }

  const toolProtocol = formatToolsProtocol(req);
  if (toolProtocol) {
    systemChunks.push(toolProtocol);
  }

  return {
    systemPrompt: systemChunks.length > 0 ? systemChunks.join('\n\n') : undefined,
    prompt: historyLines.join('\n\n')
  };
}

/**
 * 从 Gemini CLI 文本输出中提取并安全校验所有 ```gemini_tool_call 协议块，并剥离原始 JSON 块以保持答复整洁。
 */
export function extractCliToolCalls(fullText: string): {
  cleanText: string;
  toolCalls: LlmToolCall[];
} {
  const toolCalls: LlmToolCall[] = [];
  let seq = 0;

  const stripped = fullText.replace(CLI_TOOL_BLOCK_RE, (fullMatch, jsonBody: string) => {
    const trimmed = String(jsonBody ?? '').trim();
    if (!trimmed) {
      return fullMatch;
    }
    try {
      const parsed = JSON.parse(trimmed) as {
        name?: unknown;
        args?: unknown;
      };
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.name !== 'string' ||
        !parsed.name.trim()
      ) {
        return fullMatch;
      }

      seq += 1;
      const args =
        parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)
          ? (parsed.args as Record<string, unknown>)
          : {};
      toolCalls.push({
        id: `cli_call_${seq}_${Date.now().toString(36)}`,
        name: parsed.name.trim() as BrowserToolName,
        args
      });
      return '';
    } catch {
      return fullMatch;
    }
  });

  const cleanText = stripped.replace(/\n{3,}/g, '\n\n').trim();
  return { cleanText, toolCalls };
}

function streamViaDirectBridgeAdapter(
  adapter: LocalCliBridgeAdapter,
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void
): Promise<LlmCompletionResponse> {
  const runId = `cli_run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const { systemPrompt, prompt } = buildCliPrompt(req);

  return new Promise<LlmCompletionResponse>((resolve, reject) => {
    let settled = false;
    let rawText = '';
    let emittedText = '';
    let thinking = '';
    let usage: LlmUsage | undefined;

    const cleanup = () => {
      req.signal?.removeEventListener('abort', onAbort);
    };

    const flushStreamDelta = () => {
      const safeVisible = computeSafeStreamPrefix(rawText);
      if (safeVisible.startsWith(emittedText) && safeVisible.length > emittedText.length) {
        const delta = safeVisible.slice(emittedText.length);
        emittedText = safeVisible;
        onEvent({ type: 'text_delta', text: delta });
      }
    };

    const finishSuccess = (stopReason: LlmStopReason) => {
      if (settled) return;
      settled = true;
      cleanup();

      const { cleanText, toolCalls } = extractCliToolCalls(rawText);
      if (cleanText.startsWith(emittedText) && cleanText.length > emittedText.length) {
        const tailDelta = cleanText.slice(emittedText.length);
        emittedText = cleanText;
        onEvent({ type: 'text_delta', text: tailDelta });
      }
      const finalStop: LlmStopReason =
        stopReason === 'aborted'
          ? 'aborted'
          : toolCalls.length > 0
            ? 'tool_use'
            : stopReason;

      for (const call of toolCalls) {
        onEvent({ type: 'tool_call', call });
      }
      onEvent({ type: 'done', stopReason: finalStop });
      resolve({
        text: cleanText,
        thinking: thinking || undefined,
        toolCalls,
        usage,
        stopReason: finalStop
      });
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      adapter.abortCliRun(runId);
      onEvent({ type: 'done', stopReason: 'aborted' });
      const { cleanText } = extractCliToolCalls(rawText);
      resolve({
        text: cleanText,
        thinking: thinking || undefined,
        toolCalls: [],
        usage,
        stopReason: 'aborted'
      });
    };

    req.signal?.addEventListener('abort', onAbort, { once: true });

    adapter.startCliRun(
      {
        runId,
        modelId: req.modelId,
        prompt,
        systemPrompt
      },
      (ev) => {
        if (settled || ev.runId !== runId) return;
        if (ev.kind === 'thinking_delta' && ev.text) {
          thinking += ev.text;
          onEvent({ type: 'thinking_delta', text: ev.text });
        } else if (ev.kind === 'text_delta' && ev.text) {
          rawText += ev.text;
          flushStreamDelta();
        } else if (ev.kind === 'done') {
          if (!rawText && ev.text) {
            rawText = ev.text;
            flushStreamDelta();
          }
          if (ev.usage) {
            usage = ev.usage;
            onEvent({ type: 'usage', usage });
          }
          finishSuccess('end_turn');
        } else if (ev.kind === 'error') {
          settled = true;
          cleanup();
          reject(
            new LlmProviderError(ev.error || '本地 Gemini CLI 执行失败', {
              retryable: false
            })
          );
        }
      }
    );
  });
}

/**
 * 通过扩展长连接 Port 经本地宿主调用本机 Gemini CLI 执行流式补全（SW 环境下自动走直连适配器）。
 */
export function streamGeminiCliCompletion(
  req: LlmCompletionRequest,
  onEvent: (event: LlmStreamEvent) => void,
  deps: GeminiCliProviderDeps = {}
): Promise<LlmCompletionResponse> {
  if (req.signal?.aborted) {
    onEvent({ type: 'done', stopReason: 'aborted' });
    return Promise.resolve({ text: '', toolCalls: [], stopReason: 'aborted' });
  }

  const isServiceWorkerContext = typeof window === 'undefined';
  if (!deps.portFactory && isServiceWorkerContext && registeredCliBridgeAdapter) {
    return streamViaDirectBridgeAdapter(registeredCliBridgeAdapter, req, onEvent);
  }

  const createPort =
    deps.portFactory ??
    (() => {
      if (typeof chrome === 'undefined' || !chrome.runtime?.connect) {
        throw new LlmProviderError(
          '当前运行环境不支持 Chrome Runtime Port，无法连接本地 Gemini CLI',
          { retryable: false }
        );
      }
      return chrome.runtime.connect({ name: BRIDGE_CLI_PORT_NAME });
    });

  let port: chrome.runtime.Port;
  try {
    port = createPort();
  } catch (err) {
    if (!deps.portFactory && registeredCliBridgeAdapter) {
      return streamViaDirectBridgeAdapter(registeredCliBridgeAdapter, req, onEvent);
    }
    return Promise.reject(
      err instanceof LlmProviderError
        ? err
        : new LlmProviderError(
            `连接本地 Gemini CLI 通道失败：${err instanceof Error ? err.message : String(err)}`,
            { retryable: false }
          )
    );
  }

  const runId = `cli_run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const { systemPrompt, prompt } = buildCliPrompt(req);

  return new Promise<LlmCompletionResponse>((resolve, reject) => {
    let settled = false;
    let rawText = '';
    let emittedText = '';
    let thinking = '';
    let usage: LlmUsage | undefined;

    const cleanup = () => {
      req.signal?.removeEventListener('abort', onAbort);
      try {
        port.disconnect();
      } catch {
        // 忽略断开异常
      }
    };

    const flushStreamDelta = () => {
      const safeVisible = computeSafeStreamPrefix(rawText);
      if (safeVisible.startsWith(emittedText) && safeVisible.length > emittedText.length) {
        const delta = safeVisible.slice(emittedText.length);
        emittedText = safeVisible;
        onEvent({ type: 'text_delta', text: delta });
      }
    };

    const finishSuccess = (stopReason: LlmStopReason) => {
      if (settled) return;
      settled = true;
      cleanup();

      const { cleanText, toolCalls } = extractCliToolCalls(rawText);
      if (cleanText.startsWith(emittedText) && cleanText.length > emittedText.length) {
        const tailDelta = cleanText.slice(emittedText.length);
        emittedText = cleanText;
        onEvent({ type: 'text_delta', text: tailDelta });
      }
      const finalStop: LlmStopReason =
        stopReason === 'aborted'
          ? 'aborted'
          : toolCalls.length > 0
            ? 'tool_use'
            : stopReason;

      for (const call of toolCalls) {
        onEvent({ type: 'tool_call', call });
      }
      onEvent({ type: 'done', stopReason: finalStop });
      resolve({
        text: cleanText,
        thinking: thinking || undefined,
        toolCalls,
        usage,
        stopReason: finalStop
      });
    };

    const finishError = (errMsg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new LlmProviderError(errMsg, { retryable: false }));
    };

    const onAbort = () => {
      if (settled) return;
      try {
        const abortMsg: BridgeCliPortRequest = {
          type: 'CLI_RUN_ABORT',
          runId
        };
        port.postMessage(abortMsg);
      } catch {
        // 忽略中止发送失败
      }
      settled = true;
      cleanup();
      onEvent({ type: 'done', stopReason: 'aborted' });
      const { cleanText } = extractCliToolCalls(rawText);
      resolve({
        text: cleanText,
        thinking: thinking || undefined,
        toolCalls: [],
        usage,
        stopReason: 'aborted'
      });
    };

    req.signal?.addEventListener('abort', onAbort, { once: true });

    port.onMessage.addListener((raw: unknown) => {
      if (settled || !raw || typeof raw !== 'object') return;
      const msg = raw as BridgeCliPortResponse;
      if (msg.type !== 'CLI_STREAM_EVENT' || msg.event.runId !== runId) {
        return;
      }

      const ev = msg.event;
      if (ev.kind === 'thinking_delta' && ev.text) {
        thinking += ev.text;
        onEvent({ type: 'thinking_delta', text: ev.text });
      } else if (ev.kind === 'text_delta' && ev.text) {
        rawText += ev.text;
        flushStreamDelta();
      } else if (ev.kind === 'done') {
        if (!rawText && ev.text) {
          rawText = ev.text;
          flushStreamDelta();
        }
        if (ev.usage) {
          usage = ev.usage;
          onEvent({ type: 'usage', usage });
        }
        finishSuccess('end_turn');
      } else if (ev.kind === 'error') {
        finishError(ev.error || '本地 Gemini CLI 执行失败');
      }
    });

    port.onDisconnect.addListener(() => {
      if (settled) return;
      if (req.signal?.aborted) {
        onAbort();
        return;
      }
      finishError('本地 Gemini CLI 流式通道意外断开，请确认桥接宿主仍在运行');
    });

    try {
      const startMsg: BridgeCliPortRequest = {
        type: 'CLI_RUN_START',
        runId,
        modelId: req.modelId,
        prompt,
        systemPrompt
      };
      port.postMessage(startMsg);
    } catch (err) {
      finishError(
        `发送 CLI 执行请求失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  });
}

/**
 * 通过 Service Worker 向本地宿主探测 Gemini CLI 可用性与版本号。
 */
export async function pingGeminiCliProvider(
  _provider?: ProviderConfig,
  deps: GeminiCliProviderDeps = {}
): Promise<ProviderPingResult> {
  const startedAt = Date.now();
  const isServiceWorkerContext = typeof window === 'undefined';

  if (
    !deps.sendRuntimeMessage &&
    isServiceWorkerContext &&
    registeredCliBridgeAdapter?.pingCli
  ) {
    try {
      const res = await registeredCliBridgeAdapter.pingCli();
      if (res.installed) {
        const verLabel = res.version ? `v${res.version.replace(/^v/, '')}` : '版本未知';
        return {
          ok: true,
          latencyMs: res.latencyMs,
          message: `Gemini CLI 已就绪 (${verLabel})`
        };
      }
      return {
        ok: false,
        latencyMs: res.latencyMs,
        error:
          res.error ||
          '未检测到本机 Gemini CLI 或 Native Messaging 宿主，请先安装 gemini CLI 并完成宿主注册'
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  const sendMessage = deps.sendRuntimeMessage ?? defaultSendRuntimeMessage;

  try {
    const rawRes = await sendMessage({ type: 'BRIDGE_CLI_PING' });
    const res = (rawRes && typeof rawRes === 'object' ? rawRes : {}) as {
      installed?: boolean;
      version?: string;
      latencyMs?: number;
      error?: string;
    };

    const latencyMs =
      typeof res?.latencyMs === 'number' && res.latencyMs >= 0
        ? res.latencyMs
        : Date.now() - startedAt;

    if (res?.installed) {
      const verLabel = res.version ? `v${res.version.replace(/^v/, '')}` : '版本未知';
      return {
        ok: true,
        latencyMs,
        message: `Gemini CLI 已就绪 (${verLabel})`
      };
    }

    return {
      ok: false,
      latencyMs,
      error:
        res?.error ||
        '未检测到本机 Gemini CLI 或 Native Messaging 宿主，请先安装 gemini CLI 并完成宿主注册'
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error:
        err instanceof Error
          ? `无法连接本地 Gemini CLI 桥接服务：${err.message}`
          : '无法连接本地 Gemini CLI 桥接服务，请确认本地宿主已安装并重载扩展'
    };
  }
}

/**
 * 探测本地 Gemini CLI 可用性并返回默认及当前配置中的可用模型列表。
 */
export async function fetchGeminiCliModels(
  provider: ProviderConfig,
  deps: GeminiCliProviderDeps = {}
): Promise<ProviderFetchModelsResult> {
  const ping = await pingGeminiCliProvider(provider, deps);
  if (!ping.ok) {
    return {
      ok: false,
      models: [],
      latencyMs: ping.latencyMs,
      error: ping.error
    };
  }

  const mergedIds = new Set<string>();
  const models: ModelDescriptor[] = [];

  for (const preset of DEFAULT_CLI_MODELS) {
    mergedIds.add(preset.id);
    models.push({
      id: preset.id,
      label: preset.label,
      enabled: true,
      capabilities: inferModelCapabilities(preset.id),
      contextWindow: preset.contextWindow
    });
  }

  for (const existing of provider.models) {
    if (!existing.id || mergedIds.has(existing.id)) continue;
    mergedIds.add(existing.id);
    models.push({
      ...existing,
      capabilities:
        existing.capabilities.length > 0
          ? existing.capabilities
          : inferModelCapabilities(existing.id)
    });
  }

  return {
    ok: true,
    models,
    latencyMs: ping.latencyMs
  };
}
