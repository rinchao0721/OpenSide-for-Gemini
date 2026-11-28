import type {
  RecordedWorkflowStep,
  WorkflowRecordingState
} from '@gemini-chrome/shared';
import {
  checkUrlAccess,
  extractDomain,
  isRestrictedBrowserUrl,
  loadSecurityAndAgentConfig
} from '../engine/securityGuard';
import { getT } from '../i18n/runtimeLocale';

const MAX_RECORDED_STEPS = 200;

export function compileWorkflowStepsToPrompt(
  steps: RecordedWorkflowStep[]
): string {
  if (!Array.isArray(steps) || steps.length === 0) {
    return '请按以下工作流完成当前网页任务：';
  }

  let hasRedacted = false;
  const lines: string[] = ['请按以下录制步骤依次执行当前任务（若页面结构微调可自动适配语义定位）：'];

  steps.forEach((step, idx) => {
    const num = idx + 1;
    const targetDesc = step.label
      ? `「${step.label}」${step.selector ? ` (${step.selector})` : ''}`
      : step.selector || '目标元素';

    switch (step.type) {
      case 'navigate':
        lines.push(`${num}. 打开或跳转至页面：${step.url ?? ''}`);
        break;
      case 'click':
        lines.push(`${num}. 点击 ${targetDesc}`);
        break;
      case 'input':
        if (step.redacted) {
          hasRedacted = true;
          lines.push(`${num}. 在 ${targetDesc} 中填入敏感凭据（录制值已脱敏：${step.value ?? '***[已脱敏]'}，执行前请向用户确认或使用本地授权输入）`);
        } else {
          lines.push(`${num}. 在 ${targetDesc} 中输入 "${step.value ?? ''}"`);
        }
        break;
      case 'keypress':
        lines.push(`${num}. 在 ${targetDesc} 按下 ${step.key ?? 'Enter'} 键`);
        break;
      case 'submit':
        lines.push(`${num}. 提交表单 ${targetDesc}`);
        break;
      default:
        lines.push(`${num}. 执行 ${step.type} 操作 (${targetDesc})`);
        break;
    }
  });

  if (hasRedacted) {
    lines.push('\n注意：包含已脱敏的密码或令牌字段，回放时切勿臆造凭据。');
  }

  return lines.join('\n');
}

export function suggestWorkflowMeta(
  steps: RecordedWorkflowStep[],
  domain?: string
): { title: string; command: string; domain?: string } {
  const cleanDomain = domain?.trim().toLowerCase() || undefined;
  const slugBase = cleanDomain
    ? cleanDomain
        .replace(/^www\./, '')
        .split('.')[0]
        ?.replace(/[^a-z0-9-]/g, '')
    : '';
  const command = slugBase ? `/wf-${slugBase}` : '/workflow';

  const firstMeaningful = steps.find(
    (s) => s.type !== 'navigate' && Boolean(s.label)
  );
  const t = getT();
  const title = cleanDomain
    ? firstMeaningful?.label
      ? `${cleanDomain} · ${firstMeaningful.label.slice(0, 18)}`
      : t('runtime.background.recorder.titleWithDomain', { domain: cleanDomain })
    : firstMeaningful?.label
      ? t('runtime.background.recorder.titleWithLabel', {
          label: firstMeaningful.label.slice(0, 18)
        })
      : t('runtime.background.recorder.titleFallback');

  return {
    title,
    command,
    ...(cleanDomain ? { domain: cleanDomain } : {})
  };
}

export interface WorkflowStopResponse {
  ok: boolean;
  steps: RecordedWorkflowStep[];
  compiledPrompt: string;
  suggestedTitle: string;
  suggestedCommand: string;
  domain?: string;
  error?: string;
}

class WorkflowRecorderManager {
  private state: WorkflowRecordingState = {
    recording: false,
    tabId: null,
    startedAt: null,
    stepCount: 0,
    steps: []
  };

  getState(): WorkflowRecordingState {
    return {
      ...this.state,
      steps: [...this.state.steps]
    };
  }

  private broadcastState(): void {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
    chrome.runtime
      .sendMessage({
        type: 'WORKFLOW_RECORD_STATE_BROADCAST',
        state: this.getState()
      })
      .catch(() => {});
  }

  private async sendToTabWithFallback(
    tabId: number,
    message: { type: 'WORKFLOW_RECORD_START' | 'WORKFLOW_RECORD_STOP' }
  ): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) return;
    try {
      await chrome.tabs.sendMessage(tabId, message);
    } catch {
      if (message.type === 'WORKFLOW_RECORD_START' && chrome.scripting?.executeScript) {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ['content/visual-indicator.js']
        });
        await chrome.tabs.sendMessage(tabId, message);
      }
    }
  }

  async startRecording(explicitTabId?: number): Promise<{
    ok: boolean;
    state?: WorkflowRecordingState;
    error?: string;
  }> {
    let tab: chrome.tabs.Tab | null = null;
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      if (typeof explicitTabId === 'number') {
        tab = await chrome.tabs.get(explicitTabId).catch(() => null);
      } else {
        const [active] = await chrome.tabs
          .query({ active: true, lastFocusedWindow: true })
          .catch(() => []);
        tab = active ?? null;
      }
    }

    const t = getT();
    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, error: t('runtime.background.recorder.noActiveTab') };
    }

    const { security } = await loadSecurityAndAgentConfig();

    // 若从配置中心等扩展自身页发起录制，自动切换到最近访问的普通网页标签页
    const initialUrl = tab.url ?? tab.pendingUrl ?? '';
    if (initialUrl.startsWith('chrome-extension://') && typeof chrome !== 'undefined' && chrome.tabs?.query) {
      const windowTabs = await chrome.tabs
        .query({ lastFocusedWindow: true })
        .catch(() => []);
      const candidates = windowTabs
        .filter((item) => {
          const candidateUrl = item.url ?? item.pendingUrl ?? '';
          return (
            typeof item.id === 'number' &&
            Boolean(candidateUrl) &&
            !isRestrictedBrowserUrl(candidateUrl, security)
          );
        })
        .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));

      if (candidates.length === 0) {
        return {
          ok: false,
          error: t('runtime.background.recorder.noNormalTab')
        };
      }

      tab = candidates[0];
      if (typeof tab.id === 'number' && typeof chrome.tabs.update === 'function') {
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      }
    }

    if (!tab || typeof tab.id !== 'number') {
      return { ok: false, error: t('runtime.background.recorder.noActiveTab') };
    }

    const url = tab.url ?? tab.pendingUrl ?? '';

    if (isRestrictedBrowserUrl(url, security)) {
      return {
        ok: false,
        error: t('runtime.background.recorder.restrictedUrl', {
          url: url || t('runtime.background.recorder.blankPage')
        })
      };
    }

    const access = checkUrlAccess(url, security);
    if (!access.allowed) {
      return {
        ok: false,
        error:
          access.reason === 'blocked'
            ? t('runtime.background.recorder.blockedDomain', {
                rule: access.matchedRule ?? access.domain ?? ''
              })
            : t('runtime.background.recorder.blockedPage', { url })
      };
    }

    const domain = extractDomain(url) || undefined;
    this.state = {
      recording: true,
      tabId: tab.id,
      startedAt: Date.now(),
      startUrl: url,
      domain,
      stepCount: 0,
      steps: []
    };

    try {
      await this.sendToTabWithFallback(tab.id, { type: 'WORKFLOW_RECORD_START' });
    } catch (err) {
      this.state.recording = false;
      this.state.tabId = null;
      return {
        ok: false,
        error: t('runtime.background.recorder.injectFailed', {
          error: err instanceof Error ? err.message : String(err)
        })
      };
    }

    const snapshot = this.getState();
    this.broadcastState();
    return { ok: true, state: snapshot };
  }

  async stopRecording(): Promise<WorkflowStopResponse> {
    const activeTabId = this.state.tabId;
    if (typeof activeTabId === 'number') {
      await this.sendToTabWithFallback(activeTabId, {
        type: 'WORKFLOW_RECORD_STOP'
      }).catch(() => {});
    }

    const steps = [...this.state.steps];
    const domain = this.state.domain;
    this.state = {
      ...this.state,
      recording: false,
      tabId: null
    };
    this.broadcastState();

    const compiledPrompt = compileWorkflowStepsToPrompt(steps);
    const meta = suggestWorkflowMeta(steps, domain);

    return {
      ok: true,
      steps,
      compiledPrompt,
      suggestedTitle: meta.title,
      suggestedCommand: meta.command,
      domain: meta.domain
    };
  }

  recordStep(step: RecordedWorkflowStep, senderTabId?: number): void {
    if (!this.state.recording) return;
    if (
      typeof senderTabId === 'number' &&
      this.state.tabId !== null &&
      senderTabId !== this.state.tabId
    ) {
      return;
    }

    if (this.state.steps.length >= MAX_RECORDED_STEPS) return;
    this.state.steps.push(step);
    this.state.stepCount = this.state.steps.length;
    this.broadcastState();
  }

  async handleTabUpdated(
    tabId: number,
    changeInfo: { status?: string; url?: string },
    tab: chrome.tabs.Tab
  ): Promise<{ stoppedReason?: string }> {
    if (!this.state.recording || this.state.tabId !== tabId) {
      return {};
    }
    if (changeInfo.status !== 'complete') {
      return {};
    }

    const url = tab.url ?? changeInfo.url ?? '';
    const { security } = await loadSecurityAndAgentConfig();

    const t = getT();
    if (isRestrictedBrowserUrl(url, security)) {
      this.state.recording = false;
      this.state.tabId = null;
      this.broadcastState();
      return { stoppedReason: t('runtime.background.recorder.stoppedRestricted') };
    }

    const access = checkUrlAccess(url, security);
    if (!access.allowed) {
      this.state.recording = false;
      this.state.tabId = null;
      this.broadcastState();
      return {
        stoppedReason: t('runtime.background.recorder.stoppedBlocked', {
          rule: access.matchedRule ?? access.domain ?? ''
        })
      };
    }

    const lastNav = [...this.state.steps]
      .reverse()
      .find((s) => s.type === 'navigate');
    const shouldAppendNav =
      Boolean(url) &&
      (lastNav ? lastNav.url !== url : url !== this.state.startUrl || this.state.steps.length > 0);

    if (shouldAppendNav && this.state.steps.length < MAX_RECORDED_STEPS) {
      this.state.steps.push({
        type: 'navigate',
        timestamp: Date.now(),
        url
      });
      this.state.stepCount = this.state.steps.length;
    }

    await this.sendToTabWithFallback(tabId, { type: 'WORKFLOW_RECORD_START' }).catch(
      () => {}
    );
    this.broadcastState();
    return {};
  }
}

export const workflowRecorderManager = new WorkflowRecorderManager();
