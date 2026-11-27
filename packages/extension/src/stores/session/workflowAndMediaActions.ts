import type { WorkflowRecordingState } from '@gemini-chrome/shared';
import {
  executeEngineTool,
  exportSessionGif,
  getWorkflowRecordingStatus,
  hasChromeRuntime,
  startWorkflowRecording as startWorkflowRecordingRuntime,
  stopWorkflowRecording as stopWorkflowRecordingRuntime
} from '../../lib/chrome';
import type {
  SessionGetFn,
  SessionSetFn,
  SessionStoreState
} from './sessionTypes';

export function createWorkflowAndMediaActions(
  set: SessionSetFn,
  get: SessionGetFn
): Pick<
  SessionStoreState,
  | 'capturePageAttachment'
  | 'removeAttachment'
  | 'setVoiceListening'
  | 'setWorkflowRecordingState'
  | 'refreshWorkflowRecordingStatus'
  | 'startWorkflowRecording'
  | 'stopWorkflowRecording'
  | 'dismissRecordedDraft'
  | 'exportRecordedGif'
> {
  return {
    capturePageAttachment: async () => {
      const tabInfo = await get().refreshActiveTab();
      if (!hasChromeRuntime() || !tabInfo.injectable) {
        get().showToast('当前页面受限或暂不支持截屏，无法附加截图');
        return;
      }

      const res = await executeEngineTool({
        toolName: 'computer',
        input: { action: 'screenshot' },
        sessionId: get().activeSessionId,
        tabId: tabInfo.tabId ?? undefined,
        skipPermissionCheck: true
      });
      if (res.ok && res.imageBase64) {
        const mime = res.imageMimeType ?? 'image/png';
        const id = `att-${Date.now().toString(36)}`;
        set((s) => ({
          attachments: [
            ...s.attachments,
            {
              id,
              name: `${tabInfo.domain || 'page'}-${s.attachments.length + 1}.png`,
              previewUrl: `data:${mime};base64,${res.imageBase64}`
            }
          ]
        }));
        get().showToast('已捕获当前标签页真实截图');
        return;
      }

      get().showToast(res.error || '当前页面受限或暂不支持截屏，无法附加截图');
    },

    removeAttachment: (attachmentId) => {
      set((s) => ({
        attachments: s.attachments.filter((item) => item.id !== attachmentId)
      }));
    },

    setVoiceListening: (active) => {
      set({ voiceListening: active });
    },

    setWorkflowRecordingState: (state) => {
      set({
        workflowRecordingState: state,
        recordingWorkflow: Boolean(state?.recording)
      });
    },

    refreshWorkflowRecordingStatus: async () => {
      const res = await getWorkflowRecordingStatus();
      if (res.ok && res.state) {
        set({
          workflowRecordingState: res.state,
          recordingWorkflow: res.state.recording
        });
        return res.state;
      }
      return null;
    },

    startWorkflowRecording: async (tabId) => {
      const targetTabId = tabId ?? get().activeTabInfo?.tabId ?? undefined;
      const res = await startWorkflowRecordingRuntime(targetTabId);
      if (res.ok) {
        const nextState: WorkflowRecordingState = res.state ?? {
          recording: true,
          tabId: targetTabId ?? null,
          startedAt: Date.now(),
          stepCount: 0,
          steps: []
        };
        set({
          workflowRecordingState: nextState,
          recordingWorkflow: true,
          pendingRecordedDraft: null
        });
        get().showToast('已开始录制页面操作流程');
        return { ok: true };
      }
      const errMsg = res.error || '无法启动操作录制';
      get().showToast(errMsg);
      return { ok: false, error: errMsg };
    },

    stopWorkflowRecording: async () => {
      const res = await stopWorkflowRecordingRuntime();
      const stoppedState: WorkflowRecordingState = {
        recording: false,
        tabId: null,
        startedAt: null,
        domain: res.domain,
        stepCount: res.steps.length,
        steps: res.steps
      };
      set({
        workflowRecordingState: stoppedState,
        recordingWorkflow: false
      });

      if (!res.ok) {
        get().showToast(res.error || '停止操作录制失败');
        return res;
      }

      if (res.steps.length > 0) {
        set({
          pendingRecordedDraft: {
            steps: res.steps,
            compiledPrompt: res.compiledPrompt,
            suggestedTitle: res.suggestedTitle,
            suggestedCommand: res.suggestedCommand,
            domain: res.domain
          }
        });
      } else {
        set({ pendingRecordedDraft: null });
        get().showToast('已停止录制，未捕获到可保存的操作步骤');
      }
      return res;
    },

    dismissRecordedDraft: () => {
      set({ pendingRecordedDraft: null });
    },

    exportRecordedGif: async (sessionId) => {
      const res = await exportSessionGif(sessionId ?? get().activeSessionId);
      if (res.ok) {
        get().showToast('已生成操作回放 GIF 并在新标签页打开');
        return true;
      }
      get().showToast(
        res.error || '暂无可导出的录制帧，请先执行操作或使用 GIF 工具录制帧'
      );
      return false;
    }
  };
}
