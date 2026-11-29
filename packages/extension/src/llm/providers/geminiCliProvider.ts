import {
  BRIDGE_CLI_PORT_NAME,
  type BridgeCliPortRequest,
  type BridgeCliPortResponse,
  type CliStreamChunkEvent,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmStopReason,
  type LlmStreamEvent,
  type LlmToolCall,
  type LlmUsage,
  type ModelDescriptor,
  type ProviderConfig,
  type ProviderFetchModelsResult,
  type ProviderPingResult
} from '@gemini-chrome/shared';
import {
  computeSafeStreamPrefix,
  extractPromptToolCalls,
  serializeConversationPrompt
} from './promptToolProtocol';
import { inferModelCapabilities, LlmProviderError } from './shared';

export { computeSafeStreamPrefix };

export interface LocalCliBridgeAdapter {
  startCliRun: (
    req: {
      runId: string;
      modelId: string;
      prompt: string;
      systemPrompt?: string;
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

/**
 * 将结构化对话消息与可用工具协议序列化为本地 Gemini CLI 所需的连续提示词与系统指令。
 */
export function buildCliPrompt(req: LlmCompletionRequest): {
  systemPrompt?: string;
  prompt: string;
} {
  return serializeConversationPrompt(req);
}

/**
 * 从 Gemini CLI 文本输出中提取并安全校验所有 ```gemini_tool_call 协议块，并剥离原始 JSON 块以保持答复整洁。
 */
export function extractCliToolCalls(fullText: string): {
  cleanText: string;
  toolCalls: LlmToolCall[];
} {
  return extractPromptToolCalls(fullText, {
    idPrefix: 'cli_call',
    enableFallbackBlocks: false
  });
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
