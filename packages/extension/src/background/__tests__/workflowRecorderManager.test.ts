import { afterEach, describe, expect, it, vi } from 'vitest';
import { getT } from '../../i18n';
import {
  DEFAULT_PROFILES,
  DEFAULT_SECURITY_CONFIG,
  type RecordedWorkflowStep
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import {
  compileWorkflowStepsToPrompt,
  suggestWorkflowMeta,
  workflowRecorderManager
} from '../workflowRecorderManager';

function setupChromeStub(initialUrl: string) {
  let tabUrl = initialUrl;
  const tabsSendMessage = vi.fn(async () => ({}));
  const runtimeSendMessage = vi.fn(async () => ({}));

  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async () => ({
          [SETTINGS_STORAGE_KEY]: {
            security: DEFAULT_SECURITY_CONFIG,
            profiles: DEFAULT_PROFILES,
            activeProfileId: DEFAULT_PROFILES[0].id
          }
        }))
      }
    },
    tabs: {
      query: vi.fn(async () => [
        {
          id: 7,
          url: tabUrl,
          title: 'Test Page',
          active: true,
          windowId: 1
        }
      ]),
      get: vi.fn(async (id: number) => ({
        id,
        url: tabUrl,
        title: 'Test Page',
        active: true,
        windowId: 1
      })),
      sendMessage: tabsSendMessage
    },
    scripting: {
      executeScript: vi.fn(async () => [])
    },
    runtime: {
      sendMessage: runtimeSendMessage
    }
  });

  return {
    setTabUrl: (next: string) => {
      tabUrl = next;
    },
    tabsSendMessage,
    runtimeSendMessage
  };
}

describe('workflowRecorderManager', () => {
  afterEach(async () => {
    if (workflowRecorderManager.getState().recording) {
      await workflowRecorderManager.stopRecording();
    }
    vi.unstubAllGlobals();
  });

  it('compileWorkflowStepsToPrompt 与 suggestWorkflowMeta 准确生成结构化指令与脱敏说明', () => {
    const steps: RecordedWorkflowStep[] = [
      { type: 'navigate', timestamp: 1000, url: 'https://github.com/login' },
      {
        type: 'input',
        timestamp: 2000,
        selector: '#login_field',
        label: '用户名',
        value: 'alice'
      },
      {
        type: 'input',
        timestamp: 3000,
        selector: '#password',
        label: '密码',
        value: '***[已脱敏]',
        redacted: true
      },
      {
        type: 'click',
        timestamp: 4000,
        selector: 'input[type="submit"]',
        label: 'Sign in'
      }
    ];

    const prompt = compileWorkflowStepsToPrompt(steps);
    expect(prompt).toContain('1. 打开或跳转至页面：https://github.com/login');
    expect(prompt).toContain('输入 "alice"');
    expect(prompt).toContain('***[已脱敏]');
    expect(prompt).toContain('已脱敏的密码或令牌字段');

    const meta = suggestWorkflowMeta(steps, 'github.com');
    expect(meta.command).toBe('/wf-github');
    expect(meta.domain).toBe('github.com');
    expect(meta.title).toContain('github.com');
  });

  it('拒绝在受限协议页或高危黑名单域名启动录制', async () => {
    const t = getT();
    setupChromeStub('chrome://settings');
    const restrictedRes = await workflowRecorderManager.startRecording();
    expect(restrictedRes.ok).toBe(false);
    expect(restrictedRes.error).toBe(
      t('runtime.background.recorder.restrictedUrl', { url: 'chrome://settings' })
    );

    setupChromeStub('https://ebank.bank.com/transfer');
    const blockedRes = await workflowRecorderManager.startRecording();
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.error).toBe(
      t('runtime.background.recorder.blockedDomain', { rule: '*.bank.*' })
    );
  });

  it('跨页导航自动记录 navigate 并维持录制，进入黑名单页时安全停止', async () => {
    const stub = setupChromeStub('https://github.com/trending');
    const started = await workflowRecorderManager.startRecording();
    expect(started.ok).toBe(true);
    expect(started.state?.recording).toBe(true);

    // 模拟跳转到合法子页
    stub.setTabUrl('https://github.com/trending/typescript');
    const navRes = await workflowRecorderManager.handleTabUpdated(
      7,
      { status: 'complete', url: 'https://github.com/trending/typescript' },
      { id: 7, url: 'https://github.com/trending/typescript' } as chrome.tabs.Tab
    );
    expect(navRes.stoppedReason).toBeUndefined();
    expect(workflowRecorderManager.getState().steps).toHaveLength(1);
    expect(workflowRecorderManager.getState().steps[0]).toMatchObject({
      type: 'navigate',
      url: 'https://github.com/trending/typescript'
    });

    // 模拟跳转到高危黑名单页，应自动中止录制
    stub.setTabUrl('https://www.paypal.com/signin');
    const stoppedRes = await workflowRecorderManager.handleTabUpdated(
      7,
      { status: 'complete', url: 'https://www.paypal.com/signin' },
      { id: 7, url: 'https://www.paypal.com/signin' } as chrome.tabs.Tab
    );
    expect(stoppedRes.stoppedReason).toBe(
      getT()('runtime.background.recorder.stoppedBlocked', { rule: 'paypal.com' })
    );
    expect(workflowRecorderManager.getState().recording).toBe(false);
  });

  it('从配置中心等扩展页面启动录制时自动切换并激活最近访问的普通网页标签页', async () => {
    const tabsSendMessage = vi.fn(async () => ({}));
    const tabsUpdate = vi.fn(async () => ({}));
    const runtimeSendMessage = vi.fn(async () => ({}));

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async () => ({
            [SETTINGS_STORAGE_KEY]: {
              security: DEFAULT_SECURITY_CONFIG,
              profiles: DEFAULT_PROFILES,
              activeProfileId: DEFAULT_PROFILES[0].id
            }
          }))
        }
      },
      tabs: {
        query: vi.fn(async (queryInfo: { active?: boolean }) => {
          if (queryInfo.active) {
            return [
              {
                id: 3,
                url: 'chrome-extension://abcdefghijklmnop/options.html?tab=security',
                active: true,
                windowId: 1
              }
            ];
          }
          return [
            {
              id: 3,
              url: 'chrome-extension://abcdefghijklmnop/options.html?tab=security',
              lastAccessed: 300
            },
            {
              id: 8,
              url: 'chrome://extensions/',
              lastAccessed: 250
            },
            {
              id: 12,
              url: 'https://example.com/form',
              lastAccessed: 200
            }
          ];
        }),
        update: tabsUpdate,
        sendMessage: tabsSendMessage
      },
      scripting: {
        executeScript: vi.fn(async () => [])
      },
      runtime: {
        sendMessage: runtimeSendMessage
      }
    });

    const res = await workflowRecorderManager.startRecording();
    expect(res.ok).toBe(true);
    expect(tabsUpdate).toHaveBeenCalledWith(12, { active: true });
    expect(res.state?.tabId).toBe(12);
    expect(res.state?.domain).toBe('example.com');
    expect(tabsSendMessage).toHaveBeenCalledWith(12, { type: 'WORKFLOW_RECORD_START' });
  });
});
