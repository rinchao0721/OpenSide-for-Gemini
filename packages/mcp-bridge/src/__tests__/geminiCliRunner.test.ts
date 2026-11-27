import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliStreamChunkEvent } from '@gemini-chrome/shared';
import {
  GeminiCliRunner,
  parseGeminiCliNdjsonLine,
  resolveCliWorkspaceDir
} from '../geminiCliRunner';

describe('geminiCliRunner NDJSON 解析与进程控制', () => {
  it('准确解析 init / message delta / 非 delta / 顶层与嵌套 stats / error', () => {
    expect(parseGeminiCliNdjsonLine('')).toBeNull();
    expect(parseGeminiCliNdjsonLine('[WARN] non-json log')).toBeNull();

    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'init',
          session_id: 'sess-1',
          model: 'gemini-3.5-flash'
        })
      )
    ).toEqual({
      kind: 'init',
      sessionId: 'sess-1',
      modelId: 'gemini-3.5-flash'
    });

    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'message',
          role: 'assistant',
          content: '你好，',
          delta: true
        })
      )
    ).toEqual({
      kind: 'text_delta',
      text: '你好，',
      isDelta: true
    });

    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'message',
          role: 'assistant',
          content: '完整正文',
          delta: false
        })
      )
    ).toEqual({
      kind: 'text_delta',
      text: '完整正文',
      isDelta: false
    });

    // 顶层 stats
    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'result',
          response: '兜底响应',
          stats: {
            input_tokens: 120,
            output_tokens: 35,
            total_tokens: 155
          }
        })
      )
    ).toEqual({
      kind: 'result',
      text: '兜底响应',
      usage: {
        inputTokens: 120,
        outputTokens: 35,
        totalTokens: 155
      }
    });

    // 嵌套 result.stats（prompt_tokens / response_tokens）
    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'result',
          result: {
            response: '嵌套正文',
            stats: {
              prompt_tokens: 50,
              response_tokens: 20
            }
          }
        })
      )
    ).toEqual({
      kind: 'result',
      text: '嵌套正文',
      usage: {
        inputTokens: 50,
        outputTokens: 20,
        totalTokens: 70
      }
    });

    expect(
      parseGeminiCliNdjsonLine(
        JSON.stringify({
          type: 'error',
          error: { message: 'Model quota exceeded' }
        })
      )
    ).toEqual({
      kind: 'error',
      error: 'Model quota exceeded'
    });
  });

  it('通过 stdin 传参并流式消费子进程 NDJSON 输出', async () => {
    const mockScript = `
      let input = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (c) => { input += c; });
      process.stdin.on('end', () => {
        console.log(JSON.stringify({ type: 'init', session_id: 's-99', model: 'gemini-3.5-flash' }));
        console.log(JSON.stringify({ type: 'message', role: 'assistant', content: '收到:', delta: true }));
        console.log(JSON.stringify({ type: 'message', role: 'assistant', content: input.trim(), delta: true }));
        console.log(JSON.stringify({ type: 'result', stats: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }));
      });
    `;

    const runner = new GeminiCliRunner({
      commandResolver: async () => process.execPath,
      commandBuilder: (cliPath) => ({
        command: cliPath,
        args: ['-e', mockScript]
      })
    });

    const events: CliStreamChunkEvent[] = [];
    await runner.startRun(
      {
        runId: 'run-1',
        modelId: 'gemini-3.5-flash',
        systemPrompt: 'SYS',
        prompt: 'HELLO'
      },
      (event) => events.push(event)
    );

    expect(events).toEqual([
      {
        runId: 'run-1',
        kind: 'init',
        sessionId: 's-99',
        modelId: 'gemini-3.5-flash'
      },
      {
        runId: 'run-1',
        kind: 'text_delta',
        text: '收到:'
      },
      {
        runId: 'run-1',
        kind: 'text_delta',
        text: 'SYS\n\nHELLO'
      },
      {
        runId: 'run-1',
        kind: 'done',
        usage: {
          inputTokens: 10,
          outputTokens: 5,
          totalTokens: 15
        }
      }
    ]);
    expect(runner.activeRunCount).toBe(0);
  });

  it('支持 abortRun 立即中止正在运行的子进程并清理状态', async () => {
    const longRunningScript = `
      process.stdin.resume();
      console.log(JSON.stringify({ type: 'init', session_id: 's-abort', model: 'gemini-3.5-flash' }));
      setInterval(() => {}, 1000);
    `;

    const runner = new GeminiCliRunner({
      commandResolver: async () => process.execPath,
      commandBuilder: (cliPath) => ({
        command: cliPath,
        args: ['-e', longRunningScript]
      })
    });

    const events: CliStreamChunkEvent[] = [];
    let aborted = false;

    const runPromise = runner.startRun(
      {
        runId: 'run-abort',
        modelId: 'gemini-3.5-flash',
        prompt: 'long task'
      },
      (event) => {
        events.push(event);
        if (event.kind === 'init' && !aborted) {
          aborted = true;
          expect(runner.abortRun('run-abort')).toBe(true);
        }
      }
    );

    await runPromise;

    expect(aborted).toBe(true);
    expect(runner.activeRunCount).toBe(0);
    expect(events.some((e) => e.kind === 'error')).toBe(true);
  });

  describe('CLI 工作目录隔离', () => {
    const tempDirs: string[] = [];

    afterEach(() => {
      for (const dir of tempDirs.splice(0, tempDirs.length)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('resolveCliWorkspaceDir 按平台与环境变量解析隔离目录', () => {
      expect(
        resolveCliWorkspaceDir({
          platform: 'win32',
          env: { LOCALAPPDATA: 'D:\\LocalData' },
          homedir: () => 'C:\\Users\\demo'
        })
      ).toBe(path.join('D:\\LocalData', 'OpenSide', 'cli-workspace'));

      expect(
        resolveCliWorkspaceDir({
          platform: 'win32',
          env: {},
          homedir: () => 'C:\\Users\\demo'
        })
      ).toBe(path.join('C:\\Users\\demo', 'AppData', 'Local', 'OpenSide', 'cli-workspace'));

      expect(
        resolveCliWorkspaceDir({
          platform: 'linux',
          env: {},
          homedir: () => '/home/demo'
        })
      ).toBe(path.join('/home/demo', '.openside', 'cli-workspace'));
    });

    it('spawn 子进程使用隔离工作目录并自动创建目录', async () => {
      const baseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-ws-'));
      tempDirs.push(baseTemp);
      const isolatedDir = path.join(baseTemp, 'OpenSide', 'cli-workspace');

      const cwdReportScript = `
        process.stdin.resume();
        process.stdin.on('end', () => {
          console.log(JSON.stringify({ type: 'message', role: 'assistant', content: process.cwd(), delta: true }));
          console.log(JSON.stringify({ type: 'result' }));
        });
      `;

      const runner = new GeminiCliRunner({
        commandResolver: async () => process.execPath,
        commandBuilder: (cliPath) => ({
          command: cliPath,
          args: ['-e', cwdReportScript]
        }),
        workspaceDirResolver: () => isolatedDir
      });

      const events: CliStreamChunkEvent[] = [];
      await runner.startRun(
        {
          runId: 'run-cwd',
          modelId: 'gemini-3.5-flash',
          prompt: 'check cwd'
        },
        (event) => events.push(event)
      );

      expect(fs.existsSync(isolatedDir)).toBe(true);
      const textEvent = events.find((e) => e.kind === 'text_delta');
      expect(textEvent).toBeDefined();
      if (textEvent?.kind === 'text_delta') {
        expect(path.resolve(textEvent.text ?? '')).toBe(path.resolve(isolatedDir));
      }
    });

    it('工作目录创建失败时返回错误事件且不启动子进程', async () => {
      const baseTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-ws-fail-'));
      tempDirs.push(baseTemp);
      const blockingFile = path.join(baseTemp, 'not-a-dir');
      fs.writeFileSync(blockingFile, 'occupied');
      const invalidWorkspace = path.join(blockingFile, 'cli-workspace');

      const commandBuilder = vi.fn((cliPath: string) => ({
        command: cliPath,
        args: ['-e', 'process.exit(0)']
      }));

      const runner = new GeminiCliRunner({
        commandResolver: async () => process.execPath,
        commandBuilder,
        workspaceDirResolver: () => invalidWorkspace
      });

      const events: CliStreamChunkEvent[] = [];
      await runner.startRun(
        {
          runId: 'run-cwd-fail',
          modelId: 'gemini-3.5-flash',
          prompt: 'should fail'
        },
        (event) => events.push(event)
      );

      expect(events).toHaveLength(1);
      expect(events[0].kind).toBe('error');
      if (events[0].kind === 'error') {
        expect(events[0].error).toContain('创建 CLI 隔离工作目录失败');
      }
      expect(runner.activeRunCount).toBe(0);
    });
  });
});
