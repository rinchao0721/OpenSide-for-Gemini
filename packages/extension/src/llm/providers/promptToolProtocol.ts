import type {
  BrowserToolName,
  LlmCompletionRequest,
  LlmContentPart,
  LlmMessage,
  LlmToolCall,
  ToolDefinition
} from '@gemini-chrome/shared';

export const PROMPT_TOOL_LANG = 'gemini_tool_call';

const PROMPT_TOOL_ALIASES = new Set(['gemini_tool_call', 'gemini-tool-call']);
const FALLBACK_TOOL_LANGS = new Set(['', 'json']);
const CODE_FENCE_BLOCK_RE = /```([a-zA-Z0-9_-]*)[ \t]*(?:\r?\n)?([\s\S]*?)```/g;

let promptCallCounter = 0;

export interface PromptStreamPrefixOptions {
  allowedToolNames?: ReadonlySet<string> | readonly string[];
}

export interface ExtractPromptToolCallsOptions {
  allowedToolNames?: ReadonlySet<string> | readonly string[];
  idPrefix?: string;
  enableFallbackBlocks?: boolean;
}

export interface SerializeConversationOptions {
  startIndex?: number;
  skipLeadingAssistant?: boolean;
  includeSystemPrompt?: boolean;
  includeToolsProtocol?: boolean;
  maxTotalChars?: number;
  continuationHint?: string;
}

function toAllowedToolSet(
  allowedToolNames?: ReadonlySet<string> | readonly string[]
): Set<string> | undefined {
  if (!allowedToolNames) return undefined;
  return allowedToolNames instanceof Set
    ? new Set(allowedToolNames)
    : new Set(allowedToolNames);
}

function parseToolCallJson(
  body: string,
  options: { isFallback: boolean; allowedSet?: Set<string> }
): { name: BrowserToolName; args: Record<string, unknown> } | null {
  const trimmed = body.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.name !== 'string' || !record.name.trim()) {
    return null;
  }

  const name = record.name.trim();
  if (options.isFallback) {
    // 兜底 JSON 块仅接受纯粹的 { name, args? } 结构，避免误伤普通示例 JSON
    const keys = Object.keys(record);
    if (!keys.every((key) => key === 'name' || key === 'args')) {
      return null;
    }
    if (options.allowedSet) {
      if (!options.allowedSet.has(name)) {
        return null;
      }
    } else if (
      !record.args ||
      typeof record.args !== 'object' ||
      Array.isArray(record.args)
    ) {
      return null;
    }
  }

  const args =
    record.args && typeof record.args === 'object' && !Array.isArray(record.args)
      ? (record.args as Record<string, unknown>)
      : {};

  return {
    name: name as BrowserToolName,
    args
  };
}

function holdTrailingTicks(text: string): string {
  const match = text.match(/`{1,2}$/);
  return match ? text.slice(0, text.length - match[0].length) : text;
}

function skipExcessNewlinesAfterHiddenBlock(
  out: string,
  rawText: string,
  nextCursor: number
): number {
  let cursor = nextCursor;
  if (!out) {
    while (
      cursor < rawText.length &&
      (rawText[cursor] === '\r' || rawText[cursor] === '\n')
    ) {
      cursor += 1;
    }
    return cursor;
  }

  let trailingNewlines = 0;
  for (let i = out.length - 1; i >= 0 && out[i] === '\n'; i--) {
    trailingNewlines += 1;
  }
  const allowedMore = Math.max(0, 2 - trailingNewlines);
  let seenNewlines = 0;
  while (cursor < rawText.length) {
    if (rawText[cursor] === '\r' && rawText[cursor + 1] === '\n') {
      if (seenNewlines >= allowedMore) {
        cursor += 2;
        continue;
      }
      seenNewlines += 1;
      cursor += 2;
      continue;
    }
    if (rawText[cursor] === '\n') {
      if (seenNewlines >= allowedMore) {
        cursor += 1;
        continue;
      }
      seenNewlines += 1;
      cursor += 1;
      continue;
    }
    break;
  }
  return cursor;
}

/**
 * 计算流式阶段可安全展示的前缀：隐藏疑似或完整的工具调用代码块，普通代码块实时透传。
 */
export function computeSafeStreamPrefix(
  rawText: string,
  options?: PromptStreamPrefixOptions
): string {
  const allowedSet = toAllowedToolSet(options?.allowedToolNames);
  const hasFallbackWhitelist = Boolean(allowedSet && allowedSet.size > 0);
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

    const matchedAlias = PROMPT_TOOL_ALIASES.has(lowerHeader)
      ? lowerHeader
      : Array.from(PROMPT_TOOL_ALIASES).find(
          (alias) =>
            lowerHeader.startsWith(alias) &&
            (trimmedHeader.length === alias.length || /\s/.test(trimmedHeader[alias.length]))
        );

    if (matchedAlias) {
      const leadingSpaces = afterTicks.length - trimmedHeader.length;
      const bodyStart = fenceStart + 3 + leadingSpaces + matchedAlias.length;
      const closeIdx = rawText.indexOf('```', bodyStart);
      if (closeIdx === -1) {
        return out;
      }

      const body = rawText.slice(bodyStart, closeIdx);
      if (parseToolCallJson(body, { isFallback: false })) {
        cursor = skipExcessNewlinesAfterHiddenBlock(out, rawText, closeIdx + 3);
        continue;
      }

      out += rawText.slice(fenceStart, closeIdx + 3);
      cursor = closeIdx + 3;
      continue;
    }

    // 围栏头尚未出现换行，若仍可能是工具调用头或白名单 JSON 对象则暂停输出等待后续分片
    const newlineIdx = afterTicks.indexOf('\n');
    if (newlineIdx === -1) {
      const headerCandidate = afterTicks.replace(/\r$/, '').trimStart().toLowerCase();
      const maybeToolAlias = Array.from(PROMPT_TOOL_ALIASES).some((alias) =>
        alias.startsWith(headerCandidate)
      );
      const maybeFallbackHeader =
        hasFallbackWhitelist &&
        (headerCandidate === '' ||
          'json'.startsWith(headerCandidate) ||
          headerCandidate.startsWith('{'));
      if (headerCandidate === '' || maybeToolAlias || maybeFallbackHeader) {
        return out;
      }
      out += rawText.slice(fenceStart);
      return out;
    }

    const headerLang = afterTicks.slice(0, newlineIdx).replace(/\r$/, '').trim().toLowerCase();
    const closeIdx = rawText.indexOf('```', fenceStart + 3);

    if (hasFallbackWhitelist && FALLBACK_TOOL_LANGS.has(headerLang)) {
      const bodyStart = fenceStart + 3 + newlineIdx + 1;
      if (closeIdx === -1) {
        const partialBody = rawText.slice(bodyStart).trimStart();
        if (partialBody === '' || partialBody.startsWith('{')) {
          return out;
        }
        out += rawText.slice(fenceStart);
        return out;
      }

      const body = rawText.slice(bodyStart, closeIdx);
      if (parseToolCallJson(body, { isFallback: true, allowedSet })) {
        cursor = skipExcessNewlinesAfterHiddenBlock(out, rawText, closeIdx + 3);
        continue;
      }
      out += rawText.slice(fenceStart, closeIdx + 3);
      cursor = closeIdx + 3;
      continue;
    }

    if (closeIdx === -1) {
      out += rawText.slice(fenceStart);
      return out;
    }

    out += rawText.slice(fenceStart, closeIdx + 3);
    cursor = closeIdx + 3;
  }

  return out;
}

/**
 * 将可用工具清单格式化为统一的文本工具调用协议说明。
 */
export function formatToolsProtocol(tools?: ToolDefinition[]): string {
  if (!tools || tools.length === 0) {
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

  for (const tool of tools) {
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

function serializeSingleMessageBlock(msg: LlmMessage): string | null {
  if (msg.role === 'system') return null;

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

  if (partBlocks.length === 0) return null;
  return `[${roleLabel}]\n${partBlocks.join('\n')}`;
}

function truncateTextAtLineBoundary(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 24) return text.slice(0, Math.max(0, maxChars));

  const suffix = '\n...[内容过长已截断]';
  const budget = Math.max(16, maxChars - suffix.length);
  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;

  for (const line of lines) {
    const nextUsed = kept.length === 0 ? line.length : used + 1 + line.length;
    if (nextUsed > budget) break;
    kept.push(line);
    used = nextUsed;
  }

  if (kept.length === 0) {
    return `${text.slice(0, budget)}${suffix}`;
  }
  return `${kept.join('\n')}${suffix}`;
}

function compactHistoryBlocks(blocks: string[], maxChars: number): string {
  const joined = blocks.join('\n\n');
  if (joined.length <= maxChars) return joined;
  if (blocks.length === 0) return '';
  if (blocks.length === 1) {
    return truncateTextAtLineBoundary(blocks[0], maxChars);
  }

  const firstSummaryLimit = Math.min(600, Math.max(120, Math.floor(maxChars * 0.2)));
  const firstSummary = truncateTextAtLineBoundary(blocks[0], firstSummaryLimit);
  const keptTail: string[] = [];
  let tailUsed = 0;

  // 估算省略提示占位长度，优先保留首条摘要与尾部最新交互
  const reservedBase = firstSummary.length + 64;
  const tailBudget = Math.max(200, maxChars - reservedBase);

  for (let i = blocks.length - 1; i >= 1; i--) {
    const block = blocks[i];
    const nextSize = keptTail.length === 0 ? block.length : tailUsed + 2 + block.length;
    if (nextSize <= tailBudget) {
      keptTail.unshift(block);
      tailUsed = nextSize;
    } else {
      if (keptTail.length === 0) {
        keptTail.unshift(truncateTextAtLineBoundary(block, tailBudget));
      }
      break;
    }
  }

  const omittedCount = Math.max(0, blocks.length - 1 - keptTail.length);
  if (omittedCount === 0) {
    return [firstSummary, ...keptTail].join('\n\n');
  }

  const omittedNote = `...[已省略中间 ${omittedCount} 条较早历史以适配输入长度限制]...`;
  return [firstSummary, omittedNote, ...keptTail].join('\n\n');
}

/**
 * 将结构化对话消息、系统指令与工具协议序列化为纯文本提示词（支持增量切片与超长历史截断）。
 */
export function serializeConversationPrompt(
  req: LlmCompletionRequest,
  options: SerializeConversationOptions = {}
): {
  systemPrompt?: string;
  prompt: string;
} {
  const includeSystemPrompt = options.includeSystemPrompt !== false;
  const includeToolsProtocol = options.includeToolsProtocol !== false;
  const systemChunks: string[] = [];

  if (includeSystemPrompt) {
    if (req.systemPrompt?.trim()) {
      systemChunks.push(req.systemPrompt.trim());
    }
    for (const msg of req.messages) {
      if (msg.role !== 'system') continue;
      const sysText = msg.parts
        .filter((p): p is Extract<LlmContentPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (sysText) {
        systemChunks.push(sysText);
      }
    }
  }

  if (includeToolsProtocol) {
    const toolProtocol = formatToolsProtocol(req.tools);
    if (toolProtocol) {
      systemChunks.push(toolProtocol);
    }
  }

  const startIndex = Math.max(0, options.startIndex ?? 0);
  let slice = req.messages.slice(startIndex);
  if (options.skipLeadingAssistant) {
    let firstNonAssistant = 0;
    while (firstNonAssistant < slice.length && slice[firstNonAssistant].role === 'assistant') {
      firstNonAssistant += 1;
    }
    if (firstNonAssistant < slice.length) {
      slice = slice.slice(firstNonAssistant);
    }
  }

  const historyBlocks: string[] = [];
  for (const msg of slice) {
    const formatted = serializeSingleMessageBlock(msg);
    if (formatted) {
      historyBlocks.push(formatted);
    }
  }

  if (options.continuationHint?.trim()) {
    historyBlocks.push(options.continuationHint.trim());
  }

  let systemPrompt = systemChunks.length > 0 ? systemChunks.join('\n\n') : undefined;
  let prompt = historyBlocks.join('\n\n');

  if (typeof options.maxTotalChars === 'number' && options.maxTotalChars > 0) {
    const sysLen = systemPrompt ? systemPrompt.length + 2 : 0;
    if (sysLen + prompt.length > options.maxTotalChars) {
      if (systemPrompt && sysLen > options.maxTotalChars - 600) {
        const cappedSysBudget = Math.max(400, Math.floor(options.maxTotalChars * 0.45));
        systemPrompt = truncateTextAtLineBoundary(systemPrompt, cappedSysBudget);
      }
      const nextSysLen = systemPrompt ? systemPrompt.length + 2 : 0;
      const historyBudget = Math.max(400, options.maxTotalChars - nextSysLen);
      prompt = compactHistoryBlocks(historyBlocks, historyBudget);
    }
  }

  return {
    systemPrompt,
    prompt
  };
}

function isAllowedToolCollection(
  value: unknown
): value is ReadonlySet<string> | readonly string[] {
  return value instanceof Set || Array.isArray(value);
}

/**
 * 从模型文本输出中提取工具调用块并剥离原始 JSON，兼容网页端剥离语言头的 JSON/无头代码块。
 */
export function extractPromptToolCalls(
  fullText: string,
  allowedToolNamesOrOptions?:
    | ReadonlySet<string>
    | readonly string[]
    | ExtractPromptToolCallsOptions
): {
  cleanText: string;
  toolCalls: LlmToolCall[];
} {
  const opts: ExtractPromptToolCallsOptions = isAllowedToolCollection(
    allowedToolNamesOrOptions
  )
    ? { allowedToolNames: allowedToolNamesOrOptions }
    : (allowedToolNamesOrOptions ?? {});

  const allowedSet = toAllowedToolSet(opts.allowedToolNames);
  const idPrefix = opts.idPrefix?.trim() || 'prompt_call';
  const enableFallbackBlocks = opts.enableFallbackBlocks !== false;
  const toolCalls: LlmToolCall[] = [];
  let seq = 0;

  const stripped = fullText.replace(
    CODE_FENCE_BLOCK_RE,
    (fullMatch, rawLang: string, jsonBody: string) => {
      const lang = String(rawLang ?? '').trim().toLowerCase();
      const isCanonical = PROMPT_TOOL_ALIASES.has(lang);
      const isFallback = enableFallbackBlocks && FALLBACK_TOOL_LANGS.has(lang);

      if (!isCanonical && !isFallback) {
        return fullMatch;
      }

      const parsed = parseToolCallJson(String(jsonBody ?? ''), {
        isFallback: !isCanonical,
        allowedSet
      });
      if (!parsed) {
        return fullMatch;
      }

      seq += 1;
      promptCallCounter += 1;
      toolCalls.push({
        id: `${idPrefix}_${seq}_${Date.now().toString(36)}_${promptCallCounter.toString(36)}`,
        name: parsed.name,
        args: parsed.args
      });
      return '';
    }
  );

  const cleanText = stripped.replace(/\n{3,}/g, '\n\n').trim();
  return { cleanText, toolCalls };
}
