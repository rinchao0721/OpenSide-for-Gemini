// 本地安全与权限配置
export interface SecurityConfig {
  blockedDomains: string[];
  allowedDomains: string[];
  redactSensitiveFields: boolean;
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
}

// 定时任务配置
export interface ScheduledTaskItem {
  id: string;
  title: string;
  cronLabel: string;
  prompt: string;
  enabled: boolean;
  lastRunAt?: string;
}
