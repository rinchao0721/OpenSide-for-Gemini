// 本地安全与权限配置
export interface SecurityConfig {
  blockedDomains: string[];
  allowedDomains: string[];
  redactSensitiveFields: boolean;
}

export type RecordedWorkflowStepType =
  | 'click'
  | 'input'
  | 'keypress'
  | 'submit'
  | 'navigate';

// 录制的单步页面交互或导航动作（敏感输入仅保留脱敏占位）
export interface RecordedWorkflowStep {
  type: RecordedWorkflowStepType;
  timestamp: number;
  url?: string;
  selector?: string;
  label?: string;
  role?: string;
  value?: string;
  key?: string;
  redacted?: boolean;
}

// 工作流录制运行态
export interface WorkflowRecordingState {
  recording: boolean;
  tabId: number | null;
  startedAt: number | null;
  startUrl?: string;
  domain?: string;
  stepCount: number;
  steps: RecordedWorkflowStep[];
}

// 快捷指令 / Saved Prompt
export interface ShortcutItem {
  id: string;
  command: string;
  title: string;
  prompt: string;
  boundDomain?: string;
  enabled: boolean;
  runCount: number;
  recordedSteps?: RecordedWorkflowStep[];
  updatedAt?: number;
}

export type ScheduleType = 'interval' | 'daily' | 'weekly';
export type ScheduledExecutionMode = 'silent' | 'notify_only';
export type ScheduledRunStatus = 'ok' | 'error' | 'notified';

// 定时任务配置
export interface ScheduledTaskItem {
  id: string;
  title: string;
  cronLabel: string;
  prompt: string;
  enabled: boolean;
  lastRunAt?: string;
  scheduleType?: ScheduleType;
  intervalMinutes?: number;
  timeOfDay?: string;
  weekdays?: number[];
  executionMode?: ScheduledExecutionMode;
  playSound?: boolean;
  lastRunStatus?: ScheduledRunStatus;
  lastRunSummary?: string;
  lastRunTimestamp?: number;
}

// Offscreen 编码导出的 GIF 记录
export interface GifExportRecord {
  id: string;
  createdAt: number;
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
  byteSize: number;
  dataUrl: string;
}

// 仅提醒模式下点击通知待预填的指令数据
export interface PendingTaskPrefill {
  taskId: string;
  title: string;
  prompt: string;
  createdAt: number;
}

export const GIF_EXPORTS_STORAGE_KEY = 'gemini_chrome_gif_exports_v1';
export const PENDING_TASK_PREFILL_STORAGE_KEY = 'gemini_chrome_pending_prefill_v1';
