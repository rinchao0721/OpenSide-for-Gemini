import type {
  ActiveTabInfo,
  ChatAttachment,
  ChatSession,
  PermissionDecision,
  PlanApprovalState,
  RecordedWorkflowStep,
  WorkflowRecordingState
} from '@gemini-chrome/shared';

export const DRAFT_SESSION_ID = 'session-draft';

export interface AgentStepProgress {
  step: number;
  // 0 表示不限制最大步数
  maxSteps: number;
}

export interface RecordedWorkflowDraft {
  steps: RecordedWorkflowStep[];
  compiledPrompt: string;
  suggestedTitle: string;
  suggestedCommand: string;
  domain?: string;
}

export interface SessionStoreState {
  sessions: ChatSession[];
  activeSessionId: string;
  hydrated: boolean;
  agentRunning: boolean;
  runningSessionId: string | null;
  runningTabId: number | null;
  agentStepInfo: AgentStepProgress | null;
  compactingSession: boolean;
  credentialGuideMessageIds: string[];
  activeTabInfo: ActiveTabInfo | null;
  attachments: ChatAttachment[];
  voiceListening: boolean;
  recordingWorkflow: boolean;
  workflowRecordingState: WorkflowRecordingState | null;
  pendingRecordedDraft: RecordedWorkflowDraft | null;
  pendingComposerPrefill: string | null;
  toastMessage: string | null;

  showToast: (msg: string) => void;
  hydrateSessions: (options?: { ensureGroupOnLoad?: boolean }) => Promise<void>;
  flushPersistence: () => Promise<void>;
  handlePanelTriggered: () => Promise<void>;
  handleTabChanged: () => Promise<void>;
  handleTabGroupRemoved: (groupId: number, sessionId?: string | null) => void;
  refreshActiveTab: () => Promise<ActiveTabInfo>;
  selectSession: (sessionId: string) => void;
  createNewSession: () => void;
  deleteSession: (sessionId: string) => void;
  capturePageAttachment: () => Promise<void>;
  removeAttachment: (attachmentId: string) => void;
  setVoiceListening: (active: boolean) => void;
  refreshWorkflowRecordingStatus: () => Promise<WorkflowRecordingState | null>;
  startWorkflowRecording: (tabId?: number) => Promise<{ ok: boolean; error?: string }>;
  stopWorkflowRecording: () => Promise<{
    ok: boolean;
    steps: RecordedWorkflowStep[];
    compiledPrompt: string;
    suggestedTitle: string;
    suggestedCommand: string;
    domain?: string;
    error?: string;
  }>;
  dismissRecordedDraft: () => void;
  setWorkflowRecordingState: (state: WorkflowRecordingState | null) => void;
  exportRecordedGif: (sessionId?: string) => Promise<boolean>;
  setPendingComposerPrefill: (text: string | null) => void;
  sendUserPrompt: (
    text: string,
    options?: { onAccepted?: () => void }
  ) => Promise<boolean>;
  stopAgentRun: (
    reasonText?: string,
    options?: { useReasonAsMessageText?: boolean }
  ) => void;
  compactActiveSession: () => Promise<void>;
  updatePlanState: (messageId: string, state: PlanApprovalState) => void;
  resolvePermissionDecision: (messageId: string, decision: PermissionDecision) => void;
  handleExternalUserStop: () => void;
}

export type SessionSetFn = (
  partial:
    | Partial<SessionStoreState>
    | ((state: SessionStoreState) => Partial<SessionStoreState>)
) => void;

export type SessionGetFn = () => SessionStoreState;
