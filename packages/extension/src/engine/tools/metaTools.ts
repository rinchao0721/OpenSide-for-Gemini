import {
  DEFAULT_SHORTCUTS,
  type BrowserToolName,
  type ShortcutItem
} from '@gemini-chrome/shared';
import { EngineError } from '../cdpManager';
import { gifRecorder } from '../gifRecorder';
import { checkUrlAccess, SETTINGS_STORAGE_KEY } from '../securityGuard';
import { throwIfAborted, type RegisteredTool } from './types';

async function loadShortcuts(): Promise<ShortcutItem[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return structuredClone(DEFAULT_SHORTCUTS);
  }
  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored?.[SETTINGS_STORAGE_KEY] as { shortcuts?: ShortcutItem[] } | undefined;
    if (Array.isArray(raw?.shortcuts)) {
      return raw.shortcuts;
    }
  } catch {
    // 降级读取默认快捷指令
  }
  return structuredClone(DEFAULT_SHORTCUTS);
}

export const metaTools: RegisteredTool[] = [
  {
    definition: {
      name: 'shortcuts_list',
      description: '列出当前已启用的快捷指令（Saved Prompts）列表。',
      category: 'workflow',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: '可选域名筛选，仅返回匹配或全局指令' }
        }
      }
    },
    requiresTab: false,
    execute: async (input) => {
      const list = await loadShortcuts();
      const domain = typeof input.domain === 'string' ? input.domain.trim().toLowerCase() : '';
      const filtered = list.filter((item) => {
        if (!item.enabled) return false;
        if (domain && item.boundDomain) {
          return domain.includes(item.boundDomain.toLowerCase());
        }
        return true;
      });
      return {
        text: filtered.map((s) => `${s.command} — ${s.title}`).join('\n') || '暂无可用快捷指令',
        data: filtered
      };
    }
  },
  {
    definition: {
      name: 'shortcuts_execute',
      description: '按指令 ID 或 /command 触发指定快捷指令，返回完整提示词模板与执行上下文。',
      category: 'workflow',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string', description: '快捷指令 ID' },
          command: { type: 'string', description: '快捷指令命令名，如 /summarize' },
          arguments: { type: 'string', description: '可选附加参数说明' }
        }
      }
    },
    requiresTab: false,
    execute: async (input) => {
      const list = await loadShortcuts();
      const id = typeof input.id === 'string' ? input.id.trim() : '';
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      const target = list.find(
        (s) => (id && s.id === id) || (command && s.command.toLowerCase() === command.toLowerCase())
      );
      if (!target) {
        throw new EngineError('INVALID_INPUT', `未找到快捷指令: ${id || command}`);
      }
      const extraArgs = typeof input.arguments === 'string' ? input.arguments.trim() : '';
      const steps = Array.isArray(target.recordedSteps) ? target.recordedSteps : [];
      const stepsSection =
        steps.length > 0
          ? `\n\n参考录制步骤（共 ${steps.length} 步，可结合 browser_batch 批量容错执行）：\n${steps
              .map((step, idx) => {
                const detail = [
                  step.type,
                  step.selector ? `selector=${step.selector}` : '',
                  step.label ? `label="${step.label}"` : '',
                  step.url ? `url=${step.url}` : '',
                  step.value !== undefined ? `value=${step.value}` : '',
                  step.key ? `key=${step.key}` : ''
                ]
                  .filter(Boolean)
                  .join(' ');
                return `${idx + 1}. ${detail}`;
              })
              .join('\n')}`
          : '';

      const basePrompt = extraArgs
        ? `${target.prompt}\n\n附加参数：${extraArgs}`
        : target.prompt;
      const resolvedPrompt = `${basePrompt}${stepsSection}`;

      return {
        text: resolvedPrompt,
        data: {
          shortcut: target,
          resolvedPrompt,
          ...(steps.length > 0 ? { recordedSteps: steps } : {})
        }
      };
    }
  },
  {
    definition: {
      name: 'update_plan',
      description: '更新并向用户展示当前任务的多步执行计划状态。',
      category: 'meta',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          steps: {
            type: 'array',
            description: '计划步骤列表',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                status: {
                  type: 'string',
                  enum: ['pending', 'active', 'done', 'skipped']
                }
              },
              required: ['title', 'status']
            }
          }
        },
        required: ['steps']
      }
    },
    requiresTab: false,
    execute: async (input) => {
      const steps = Array.isArray(input.steps) ? input.steps : [];
      return {
        text: `已更新计划（共 ${steps.length} 步）`,
        data: { steps }
      };
    }
  },
  {
    definition: {
      name: 'turn_answer_start',
      description: '标记本轮浏览器工具执行结束，进入向用户汇总最终回答阶段。',
      category: 'meta',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: '可选阶段摘要' }
        }
      }
    },
    requiresTab: false,
    execute: async (input) => {
      const summary = typeof input.summary === 'string' ? input.summary : '';
      return {
        text: summary || '已进入最终回答输出阶段',
        data: { readyForAnswer: true }
      };
    }
  },
  {
    definition: {
      name: 'gif_creator',
      description: '控制操作过程截图帧缓冲录制、GIF89a 编码导出并打开预览查看器。',
      category: 'workflow',
      riskLevel: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['start_recording', 'stop_recording', 'clear', 'export'],
            description: '录制控制动作'
          },
          tabId: { type: 'integer', description: '可选初始采样标签页 ID' }
        },
        required: ['action']
      }
    },
    requiresTab: false,
    execute: async (input, ctx) => {
      const action = typeof input.action === 'string' ? input.action : '';
      switch (action) {
        case 'start_recording': {
          const started = gifRecorder.startRecording(ctx.sessionId);
          if (typeof ctx.tabId === 'number') {
            await gifRecorder.maybeRecordFrame(ctx.sessionId, ctx.tabId, 'start');
          }
          return {
            text: '已开启操作帧序列录制',
            data: started
          };
        }
        case 'stop_recording': {
          const stopped = gifRecorder.stopRecording(ctx.sessionId);
          return {
            text: `已停止录制，共采集 ${stopped.frameCount} 帧（耗时 ${stopped.durationMs}ms）`,
            data: stopped
          };
        }
        case 'clear': {
          gifRecorder.clear(ctx.sessionId);
          return { text: '已清空 GIF 帧缓冲区' };
        }
        case 'export': {
          const summary = gifRecorder.exportSummary(ctx.sessionId);
          const { frames } = gifRecorder.getFrames(ctx.sessionId);
          if (frames.length === 0) {
            return {
              text: `当前帧缓冲为空，请先开启录制或执行网页操作（${summary.encoderNote}）`,
              data: { ...summary, record: null, viewerUrl: null }
            };
          }
          const exported = await gifRecorder.exportGif(ctx.sessionId);
          if (!exported.ok || !exported.record) {
            throw new EngineError('UNKNOWN', exported.error ?? 'GIF 导出失败');
          }
          return {
            text: `已导出 GIF（${exported.record.width}×${exported.record.height}，${exported.record.frameCount} 帧，${Math.round(exported.record.byteSize / 1024)} KB），已打开查看器`,
            data: {
              ...summary,
              record: exported.record,
              viewerUrl: exported.viewerUrl
            }
          };
        }
        default:
          throw new EngineError('INVALID_INPUT', `不支持的 gif_creator 动作: ${action}`);
      }
    }
  },
  {
    definition: {
      name: 'browser_batch',
      description: '按顺序串行执行多个浏览器工具步骤，每步校验安全边界并支持 AbortSignal 随时中断。',
      category: 'workflow',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '默认目标标签页 ID' },
          stopOnError: { type: 'boolean', default: true, description: '遇到错误时是否立即中止后续步骤' },
          steps: {
            type: 'array',
            description: '串行执行步骤数组',
            items: {
              type: 'object',
              properties: {
                toolName: { type: 'string', description: '工具名称' },
                input: { type: 'object', properties: {}, description: '工具入参对象' }
              },
              required: ['toolName']
            }
          }
        },
        required: ['steps']
      }
    },
    requiresTab: false,
    execute: async (input, ctx) => {
      const steps = Array.isArray(input.steps) ? input.steps : [];
      if (steps.length === 0) {
        throw new EngineError('INVALID_INPUT', 'browser_batch 需要非空 steps 数组');
      }
      const stopOnError = input.stopOnError !== false;
      const results: Array<{
        index: number;
        toolName: BrowserToolName;
        ok: boolean;
        text?: string;
        error?: string;
      }> = [];

      for (let i = 0; i < steps.length; i++) {
        throwIfAborted(ctx.signal);
        const rawStep = steps[i];
        if (!rawStep || typeof rawStep !== 'object') {
          throw new EngineError('INVALID_INPUT', `第 ${i + 1} 步格式无效`);
        }
        const stepObj = rawStep as Record<string, unknown>;
        const stepTool = (
          typeof stepObj.toolName === 'string'
            ? stepObj.toolName
            : typeof stepObj.tool === 'string'
              ? stepObj.tool
              : ''
        ) as BrowserToolName;
        if (!stepTool || stepTool === 'browser_batch') {
          throw new EngineError('INVALID_INPUT', `第 ${i + 1} 步工具名称无效或禁止嵌套批处理`);
        }
        const stepInput =
          stepObj.input && typeof stepObj.input === 'object'
            ? (stepObj.input as Record<string, unknown>)
            : {};

        const res = await ctx.executeSubTool(stepTool, stepInput, ctx.tabId);
        results.push({
          index: i,
          toolName: stepTool,
          ok: res.ok,
          text: res.text,
          error: res.error
        });

        if (!res.ok) {
          if (stopOnError) {
            throw new EngineError(
              res.errorCode ?? 'UNKNOWN',
              `批处理第 ${i + 1} 步 (${stepTool}) 失败: ${res.error ?? '未知错误'}`
            );
          }
        }

        // 每步执行后校验当前标签页 URL 是否进入高危或受限域
        const checkTabId = res.tabId ?? ctx.tabId;
        if (typeof checkTabId === 'number' && typeof chrome !== 'undefined' && chrome.tabs?.get) {
          const tab = await chrome.tabs.get(checkTabId).catch(() => null);
          if (tab?.url) {
            const access = checkUrlAccess(tab.url, ctx.security);
            if (!access.allowed && access.reason === 'blocked') {
              throw new EngineError(
                'DOMAIN_BLOCKED',
                `批处理第 ${i + 1} 步后进入高危域名 (${access.domain})，已中止后续执行`
              );
            }
          }
        }
      }

      return {
        tabId: ctx.tabId,
        text: `批处理完成，共执行 ${results.length} 步`,
        data: { steps: results }
      };
    }
  }
];
