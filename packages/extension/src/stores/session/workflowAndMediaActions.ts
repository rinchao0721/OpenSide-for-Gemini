import type { WorkflowRecordingState } from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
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
        get().showToast(getT()('runtime.session.screenshotRestricted'));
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
        get().showToast(getT()('runtime.session.screenshotCaptured'));
        return;
      }

      get().showToast(res.error || getT()('runtime.session.screenshotRestricted'));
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
        get().showToast(getT()('runtime.session.recordingStarted'));
        return { ok: true };
      }
      const errMsg = res.error || getT()('runtime.session.recordingStartFailed');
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
        get().showToast(res.error || getT()('runtime.session.recordingStopFailed'));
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
        get().showToast(getT()('runtime.session.recordingNoSteps'));
      }
      return res;
    },

    dismissRecordedDraft: () => {
      set({ pendingRecordedDraft: null });
    },

    exportRecordedGif: async (sessionId) => {
      const res = await exportSessionGif(sessionId ?? get().activeSessionId);
      if (res.ok) {
        get().showToast(getT()('runtime.session.gifExported'));
        return true;
      }
      get().showToast(res.error || getT()('runtime.session.gifNoFrames'));
      return false;
    }
  };
}
