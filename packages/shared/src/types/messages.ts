import type { ToolExecutionRequest } from './engine';

// 扩展内部跨上下文消息协议（Sidepanel <-> Service Worker <-> Content Script <-> Offscreen）
export type IndicatorPhase = 'working' | 'waiting_permission' | 'idle';

export interface CursorDemoStepPayload {
  action: 'move_to_input' | 'highlight_action' | 'click_ripple' | 'clear';
  label?: string;
}

export type ExtensionRuntimeMessage =
  | {
      type: 'VISUAL_INDICATOR_START';
      tabId?: number;
      statusText?: string;
    }
  | {
      type: 'VISUAL_INDICATOR_STOP';
      tabId?: number;
    }
  | {
      type: 'VISUAL_INDICATOR_STATE';
      tabId?: number;
      phase: IndicatorPhase;
      statusText: string;
    }
  | {
      type: 'CURSOR_DEMO_STEP';
      tabId?: number;
      payload: CursorDemoStepPayload;
    }
  | {
      type: 'VISUAL_CAPTURE_HIDE';
      tabId?: number;
    }
  | {
      type: 'VISUAL_CAPTURE_RESTORE';
      tabId?: number;
    }
  | {
      type: 'USER_STOP_AGENT';
      tabId?: number;
    }
  | {
      type: 'OPEN_OPTIONS_PAGE';
      tab?: string;
    }
  | {
      type: 'GET_ACTIVE_TAB';
    }
  | {
      type: 'OFFSCREEN_PING';
      timestamp: number;
    }
  | {
      type: 'ENGINE_LIST_TOOLS';
    }
  | {
      type: 'ENGINE_EXECUTE_TOOL';
      request: ToolExecutionRequest;
    }
  | {
      type: 'ENGINE_GET_STATUS';
    }
  | {
      type: 'ENGINE_DETACH_ALL';
    };

export interface ActiveTabInfo {
  tabId: number | null;
  url: string;
  domain: string;
  title: string;
  injectable: boolean;
}
