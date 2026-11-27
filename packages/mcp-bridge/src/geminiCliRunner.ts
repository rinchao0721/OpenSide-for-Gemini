import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CliStreamChunkEvent } from '@gemini-chrome/shared';

const execFileAsync = promisify(execFile);

const UNSAFE_SHELL_META_RE = /[&|;<>^`!\r\n]/;

export interface GeminiCliDetectionResult {
  installed: boolean;
  version?: string;
  cliPath?: string;
  latencyMs: number;
  error?: string;
}

export interface ParsedGeminiCliNdjsonEvent {
  kind: 'init' | 'text_delta' | 'thinking_delta' | 'result' | 'error';
  text?: string;
  isDelta?: boolean;
  sessionId?: string;
  modelId?: string;
  error?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

export interface GeminiCliRunRequest {
  runId: string;
  modelId: string;
  prompt: string;
  systemPrompt?: string;
}

export interface GeminiCliCommandSpec {
  command: string;
  args: string[];
}

export interface CliWorkspaceEnv {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homedir?: () => string;
}

/**
 * 解析 Gemini CLI 独立隔离工作目录，防止提示词注入诱导读取宿主当前目录文件。
 */
export function resolveCliWorkspaceDir(options: CliWorkspaceEnv = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir;

  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA?.trim() || path.join(homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'OpenSide', 'cli-workspace');
  }
  return path.join(homedir(), '.openside', 'cli-workspace');
}

export interface GeminiCliRunnerOptions {
  commandResolver?: () => Promise<string | null>;
  commandBuilder?: (cliPath: string, modelId: string) => GeminiCliCommandSpec;
  workspaceDirResolver?: () => string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function extractTextContent(rawContent: unknown): string {
  if (typeof rawContent === 'string') {
    return rawContent;
  }
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((item) => {
        if (typeof item === 'string') return item;
        if (isRecord(item) && typeof item.text === 'string') return item.text;
        return '';
      })
      .join('');
  }
  return '';
}

function extractErrorText(rawError: unknown): string {
  if (typeof rawError === 'string' && rawError.trim()) {
    return rawError.trim();
  }
  if (isRecord(rawError)) {
    if (typeof rawError.message === 'string' && rawError.message.trim()) {
      return rawError.message.trim();
    }
    if (typeof rawError.error === 'string' && rawError.error.trim()) {
      return rawError.error.trim();
    }
  }
  return '';
}

function parseUsageStats(stats: Record<string, unknown>): CliStreamChunkEvent['usage'] {
  const inputTokens = toOptionalNumber(
    stats.input_tokens ?? stats.prompt_tokens ?? stats.inputTokens
  );
  const outputTokens = toOptionalNumber(
    stats.output_tokens ?? stats.response_tokens ?? stats.outputTokens
  );
  const totalTokens =
    toOptionalNumber(stats.total_tokens ?? stats.totalTokens) ??
    (inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined);

  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined
  ) {
    return undefined;
  }

  return { inputTokens, outputTokens, totalTokens };
}

// 解析 `gemini -o stream-json` 单行 NDJSON 输出，兼容多版本字段形态
export function parseGeminiCliNdjsonLine(
  line: string
): ParsedGeminiCliNdjsonEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith('{')) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const type = typeof parsed.type === 'string' ? parsed.type : '';

  if (type === 'init') {
    const sessionId =
      typeof parsed.session_id === 'string'
        ? parsed.session_id
        : typeof parsed.sessionId === 'string'
          ? parsed.sessionId
          : undefined;
    const modelId =
      typeof parsed.model === 'string'
        ? parsed.model
        : typeof parsed.modelId === 'string'
          ? parsed.modelId
          : undefined;
    return {
      kind: 'init',
      sessionId,
      modelId
    };
  }

  if (type === 'message') {
    const role = typeof parsed.role === 'string' ? parsed.role : '';
    if (role === 'assistant') {
      const text = extractTextContent(parsed.content ?? parsed.text);
      return {
        kind: 'text_delta',
        text,
        isDelta: parsed.delta === true
      };
    }
    if (role === 'thinking') {
      const text = extractTextContent(parsed.content ?? parsed.text);
      return {
        kind: 'thinking_delta',
        text,
        isDelta: parsed.delta === true
      };
    }
    return null;
  }

  if (type === 'thinking') {
    const text = extractTextContent(parsed.content ?? parsed.text);
    return {
      kind: 'thinking_delta',
      text,
      isDelta: parsed.delta === true
    };
  }

  if (type === 'result') {
    if (parsed.status === 'error') {
      const errMsg =
        extractErrorText(parsed.error) ||
        extractErrorText(parsed.result) ||
        'Gemini CLI 返回执行错误';
      return {
        kind: 'error',
        error: errMsg
      };
    }

    const nestedResult = isRecord(parsed.result) ? parsed.result : undefined;
    const statsObj = isRecord(parsed.stats)
      ? parsed.stats
      : nestedResult && isRecord(nestedResult.stats)
        ? nestedResult.stats
        : undefined;
    const usage = statsObj ? parseUsageStats(statsObj) : undefined;

    const fallbackText =
      typeof parsed.response === 'string'
        ? parsed.response
        : nestedResult && typeof nestedResult.response === 'string'
          ? nestedResult.response
          : undefined;

    return {
      kind: 'result',
      text: fallbackText,
      usage
    };
  }

  if (type === 'error') {
    const error =
      extractErrorText(parsed.error) ||
      extractErrorText(parsed.message) ||
      'Gemini CLI 返回未知错误';
    return {
      kind: 'error',
      error
    };
  }

  return null;
}

export async function resolveGeminiCliPath(): Promise<string | null> {
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('where.exe', ['gemini'], {
        windowsHide: true,
        timeout: 4000
      });
      const candidates = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const preferred =
        candidates.find((item) => /\.(cmd|exe|bat)$/i.test(item)) ?? candidates[0];
      if (preferred && fs.existsSync(preferred)) {
        return preferred;
      }
    } catch {
      // 回落检查 npm 全局目录
    }

    const fallbackCandidates = [
      process.env.APPDATA
        ? path.join(process.env.APPDATA, 'npm', 'gemini.cmd')
        : '',
      path.join(path.dirname(process.execPath), 'gemini.cmd')
    ].filter(Boolean);

    for (const candidate of fallbackCandidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  try {
    const { stdout } = await execFileAsync('which', ['gemini'], {
      timeout: 4000
    });
    const resolved = stdout.split(/\r?\n/)[0]?.trim();
    if (resolved && fs.existsSync(resolved)) {
      return resolved;
    }
  } catch {
    // 回落常见全局安装路径
  }

  const posixCandidates = [
    '/usr/local/bin/gemini',
    '/opt/homebrew/bin/gemini',
    path.join(os.homedir(), '.npm-global', 'bin', 'gemini')
  ];
  for (const candidate of posixCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function assertSafeSpawnArg(value: string, label: string): void {
  if (UNSAFE_SHELL_META_RE.test(value)) {
    throw new Error(`${label} 包含非法控制字符`);
  }
}

function buildSpawnInvocation(
  cliPath: string,
  cliArgs: string[]
): GeminiCliCommandSpec {
  assertSafeSpawnArg(cliPath, 'CLI 路径');
  for (const arg of cliArgs) {
    assertSafeSpawnArg(arg, 'CLI 参数');
  }

  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(cliPath)) {
    // 优先直跑 npm bundle JS 入口，避免 cmd.exe 对空参数与引号的转义问题
    const bundlePath = path.join(
      path.dirname(cliPath),
      'node_modules',
      '@google',
      'gemini-cli',
      'bundle',
      'gemini.js'
    );
    if (fs.existsSync(bundlePath)) {
      return {
        command: process.execPath,
        args: [bundlePath, ...cliArgs]
      };
    }

    return {
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', cliPath, ...cliArgs]
    };
  }

  return {
    command: cliPath,
    args: cliArgs
  };
}

function formatCliExitError(code: number | null, stderrText: string): string {
  const detail = stderrText.trim();
  const lower = detail.toLowerCase();

  if (
    lower.includes('login') ||
    lower.includes('auth') ||
    lower.includes('credential') ||
    lower.includes('unauthorized')
  ) {
    return `Gemini CLI 未登录或认证失效，请先在终端运行 gemini 完成登录${detail ? `：${detail}` : ''}`;
  }
  if (lower.includes('model') && (lower.includes('not found') || lower.includes('invalid'))) {
    return `Gemini CLI 不支持当前选定模型${detail ? `：${detail}` : ''}`;
  }
  if (detail) {
    return `Gemini CLI 异常退出 (${code ?? 'unknown'})：${detail}`;
  }
  return `Gemini CLI 异常退出（退出码 ${code ?? 'unknown'}）`;
}

// 探测本机 Gemini CLI 安装状态与真实版本号
export async function detectGeminiCli(
  customResolver?: () => Promise<string | null>
): Promise<GeminiCliDetectionResult> {
  const startedAt = Date.now();
  const cliPath = await (customResolver ?? resolveGeminiCliPath)();

  if (!cliPath) {
    return {
      installed: false,
      latencyMs: Date.now() - startedAt,
      error: '未在本机 PATH 或 npm 全局目录找到 gemini 命令'
    };
  }

  try {
    const spec = buildSpawnInvocation(cliPath, ['--version']);
    const { stdout, stderr } = await execFileAsync(spec.command, spec.args, {
      windowsHide: true,
      timeout: 10_000
    });
    const combined = `${stdout}\n${stderr}`.trim();
    const versionMatch = combined.match(/\b\d+\.\d+\.\d+(?:-[\w.]+)?\b/);
    const version = versionMatch?.[0] ?? (combined.split(/\r?\n/)[0]?.trim() || undefined);
    return {
      installed: true,
      version,
      cliPath,
      latencyMs: Date.now() - startedAt
    };
  } catch (err) {
    return {
      installed: false,
      cliPath,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

function terminateChildProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) {
    try {
      child.kill();
    } catch {
      // 忽略已退出进程
    }
    return;
  }

  if (process.platform === 'win32') {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.on('error', () => {
        try {
          child.kill();
        } catch {
          // 忽略兜底异常
        }
      });
    } catch {
      try {
        child.kill();
      } catch {
        // 忽略已退出进程
      }
    }
    return;
  }

  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }

  const forceTimer = setTimeout(() => {
    try {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    } catch {
      // 忽略已退出进程
    }
  }, 1500);
  forceTimer.unref?.();
}

interface ActiveCliRun {
  runId: string;
  child: ChildProcess;
  aborted: boolean;
}

// 免 Key 本地 Gemini CLI 流式进程管理器（方案 C1）
export class GeminiCliRunner {
  private readonly activeRuns = new Map<string, ActiveCliRun>();
  private readonly commandResolver: () => Promise<string | null>;
  private readonly customCommandBuilder?: (
    cliPath: string,
    modelId: string
  ) => GeminiCliCommandSpec;
  private readonly workspaceDirResolver: () => string;

  constructor(options: GeminiCliRunnerOptions = {}) {
    this.commandResolver = options.commandResolver ?? resolveGeminiCliPath;
    this.customCommandBuilder = options.commandBuilder;
    this.workspaceDirResolver = options.workspaceDirResolver ?? resolveCliWorkspaceDir;
  }

  get activeRunCount(): number {
    return this.activeRuns.size;
  }

  async startRun(
    request: GeminiCliRunRequest,
    onEvent: (event: CliStreamChunkEvent) => void
  ): Promise<void> {
    const { runId, modelId, prompt, systemPrompt } = request;

    if (this.activeRuns.has(runId)) {
      this.abortRun(runId);
    }

    const cliPath = await this.commandResolver();
    if (!cliPath) {
      onEvent({
        runId,
        kind: 'error',
        error: '未检测到本地 Gemini CLI，请先安装并完成登录'
      });
      return;
    }

    let spec: GeminiCliCommandSpec;
    try {
      if (this.customCommandBuilder) {
        spec = this.customCommandBuilder(cliPath, modelId);
      } else {
        const cleanModel = modelId.trim();
        const cliArgs = cleanModel
          ? ['-m', cleanModel, '-o', 'stream-json', '-p', '']
          : ['-o', 'stream-json', '-p', ''];
        spec = buildSpawnInvocation(cliPath, cliArgs);
      }
    } catch (err) {
      onEvent({
        runId,
        kind: 'error',
        error: err instanceof Error ? err.message : String(err)
      });
      return;
    }

    let workspaceDir: string;
    try {
      workspaceDir = this.workspaceDirResolver();
      if (!workspaceDir || !workspaceDir.trim()) {
        throw new Error('隔离工作目录路径为空');
      }
      fs.mkdirSync(workspaceDir, { recursive: true });
    } catch (err) {
      onEvent({
        runId,
        kind: 'error',
        error: `创建 CLI 隔离工作目录失败: ${err instanceof Error ? err.message : String(err)}`
      });
      return;
    }

    const child = spawn(spec.command, spec.args, {
      cwd: workspaceDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const runState: ActiveCliRun = {
      runId,
      child,
      aborted: false
    };
    this.activeRuns.set(runId, runState);

    let lineBuffer = '';
    let stderrBuffer = '';
    let emittedText = '';
    let terminalEmitted = false;
    let latestUsage: CliStreamChunkEvent['usage'];

    const emitTerminal = (event: CliStreamChunkEvent) => {
      if (terminalEmitted) {
        return;
      }
      terminalEmitted = true;
      onEvent(event);
    };

    const handleParsedLine = (rawLine: string) => {
      const parsed = parseGeminiCliNdjsonLine(rawLine);
      if (!parsed) {
        return;
      }

      if (parsed.kind === 'init') {
        onEvent({
          runId,
          kind: 'init',
          sessionId: parsed.sessionId,
          modelId: parsed.modelId
        });
        return;
      }

      if (parsed.kind === 'thinking_delta' && parsed.text) {
        onEvent({
          runId,
          kind: 'thinking_delta',
          text: parsed.text
        });
        return;
      }

      if (parsed.kind === 'text_delta' && parsed.text) {
        if (parsed.isDelta) {
          emittedText += parsed.text;
          onEvent({
            runId,
            kind: 'text_delta',
            text: parsed.text
          });
        } else if (parsed.text !== emittedText) {
          // 非 delta 全量包仅补发新增前缀之后的内容，避免重复输出
          const deltaText = parsed.text.startsWith(emittedText)
            ? parsed.text.slice(emittedText.length)
            : parsed.text;
          if (deltaText) {
            emittedText += deltaText;
            onEvent({
              runId,
              kind: 'text_delta',
              text: deltaText
            });
          }
        }
        return;
      }

      if (parsed.kind === 'result') {
        if (parsed.usage) {
          latestUsage = parsed.usage;
        }
        if (parsed.text && !emittedText) {
          emittedText = parsed.text;
          onEvent({
            runId,
            kind: 'text_delta',
            text: parsed.text
          });
        }
        emitTerminal({
          runId,
          kind: 'done',
          usage: latestUsage
        });
        return;
      }

      if (parsed.kind === 'error') {
        emitTerminal({
          runId,
          kind: 'error',
          error: parsed.error ?? 'Gemini CLI 执行失败'
        });
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      lineBuffer += chunk.toString('utf8');
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? '';
      for (const line of lines) {
        handleParsedLine(line);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf8');
    });

    // 防止子进程提前退出时 stdin 写入触发未捕获 EPIPE
    child.stdin?.on('error', () => {});

    const combinedPrompt = systemPrompt?.trim()
      ? `${systemPrompt.trim()}\n\n${prompt}`
      : prompt;
    child.stdin?.write(combinedPrompt, 'utf8');
    child.stdin?.end();

    await new Promise<void>((resolve) => {
      child.on('error', (err) => {
        this.activeRuns.delete(runId);
        if (!runState.aborted) {
          emitTerminal({
            runId,
            kind: 'error',
            error: `启动 Gemini CLI 失败：${err.message}`
          });
        }
        resolve();
      });

      child.on('close', (code) => {
        this.activeRuns.delete(runId);

        if (lineBuffer.trim()) {
          handleParsedLine(lineBuffer);
          lineBuffer = '';
        }

        if (runState.aborted) {
          emitTerminal({
            runId,
            kind: 'error',
            error: '本地 CLI 任务已中止'
          });
          resolve();
          return;
        }

        if (code !== 0 && !terminalEmitted) {
          emitTerminal({
            runId,
            kind: 'error',
            error: formatCliExitError(code, stderrBuffer)
          });
          resolve();
          return;
        }

        if (!terminalEmitted) {
          emitTerminal({
            runId,
            kind: 'done',
            usage: latestUsage
          });
        }
        resolve();
      });
    });
  }

  abortRun(runId: string): boolean {
    const active = this.activeRuns.get(runId);
    if (!active) {
      return false;
    }
    active.aborted = true;
    this.activeRuns.delete(runId);
    terminateChildProcessTree(active.child);
    return true;
  }

  abortAll(): void {
    for (const runId of Array.from(this.activeRuns.keys())) {
      this.abortRun(runId);
    }
  }
}
