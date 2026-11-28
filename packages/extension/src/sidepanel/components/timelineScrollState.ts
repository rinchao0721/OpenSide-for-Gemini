import type { ChatMessage, ExternalMcpPermissionItem } from '@gemini-chrome/shared';

export const BOTTOM_THRESHOLD_PX = 48;

export interface ScrollMetrics {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
}

export interface TimelineScrollState {
  isFollowing: boolean;
  hasUnreadContent: boolean;
  showScrollButton: boolean;
}

export const INITIAL_TIMELINE_SCROLL_STATE: TimelineScrollState = {
  isFollowing: true,
  hasUnreadContent: false,
  showScrollButton: false
};

export type TimelineScrollAction =
  | { type: 'USER_SCROLL_UP'; canScroll?: boolean }
  | {
      type: 'SCROLL_POSITION_CHANGED';
      atBottom: boolean;
      canScroll: boolean;
      isProgrammatic: boolean;
    }
  | { type: 'NEW_CONTENT_ARRIVED' }
  | { type: 'FORCE_SCROLL_TO_BOTTOM' }
  | { type: 'RESET_FOR_SESSION' };

/** 判断滚动容器是否处于底部阈值范围内 */
export function isNearBottom(
  metrics: ScrollMetrics,
  threshold = BOTTOM_THRESHOLD_PX
): boolean {
  const { scrollTop, clientHeight, scrollHeight } = metrics;
  if (
    !Number.isFinite(scrollTop) ||
    !Number.isFinite(clientHeight) ||
    !Number.isFinite(scrollHeight)
  ) {
    return true;
  }
  return scrollHeight - (scrollTop + clientHeight) <= threshold;
}

/** 判断内容高度是否超出可视区域 */
export function isScrollable(metrics: ScrollMetrics): boolean {
  const { clientHeight, scrollHeight } = metrics;
  if (!Number.isFinite(clientHeight) || !Number.isFinite(scrollHeight)) {
    return false;
  }
  return scrollHeight - clientHeight > 1;
}

/** 贴底跟随与回到底部按钮状态机 */
export function reduceTimelineScrollState(
  state: TimelineScrollState,
  action: TimelineScrollAction
): TimelineScrollState {
  switch (action.type) {
    case 'USER_SCROLL_UP': {
      if (action.canScroll === false) {
        return state;
      }
      if (!state.isFollowing && state.showScrollButton) {
        return state;
      }
      return {
        isFollowing: false,
        hasUnreadContent: state.hasUnreadContent,
        showScrollButton: true
      };
    }
    case 'SCROLL_POSITION_CHANGED': {
      if (action.isProgrammatic) {
        return state;
      }
      if (!action.canScroll || action.atBottom) {
        if (
          state.isFollowing &&
          !state.hasUnreadContent &&
          !state.showScrollButton
        ) {
          return state;
        }
        return INITIAL_TIMELINE_SCROLL_STATE;
      }
      if (!state.isFollowing && state.showScrollButton) {
        return state;
      }
      return {
        isFollowing: false,
        hasUnreadContent: state.hasUnreadContent,
        showScrollButton: true
      };
    }
    case 'NEW_CONTENT_ARRIVED': {
      if (state.isFollowing) {
        return state;
      }
      if (state.hasUnreadContent && state.showScrollButton) {
        return state;
      }
      return {
        isFollowing: false,
        hasUnreadContent: true,
        showScrollButton: true
      };
    }
    case 'FORCE_SCROLL_TO_BOTTOM':
    case 'RESET_FOR_SESSION':
      return INITIAL_TIMELINE_SCROLL_STATE;
  }
}

export interface TimelineContentSnapshot {
  messageCount: number;
  lastMessageId: string | null;
  lastMessageRole: ChatMessage['role'] | null;
  lastTextLength: number;
  lastThinkingSteps: number;
  lastToolCount: number;
  hasLastPlan: boolean;
  hasLastPermission: boolean;
  lastCodeLength: number;
  externalPermissionCount: number;
}

/** 提取时间线内容摘要，用于区分真实新内容与局部 UI 交互 */
export function buildContentSnapshot(
  messages: ChatMessage[],
  externalPermissions: ExternalMcpPermissionItem[]
): TimelineContentSnapshot {
  const last = messages.length > 0 ? messages[messages.length - 1] : undefined;
  return {
    messageCount: messages.length,
    lastMessageId: last?.id ?? null,
    lastMessageRole: last?.role ?? null,
    lastTextLength: last?.text?.length ?? 0,
    lastThinkingSteps: last?.thinking?.steps.length ?? 0,
    lastToolCount: last?.toolCalls?.length ?? 0,
    hasLastPlan: Boolean(last?.plan),
    hasLastPermission: Boolean(last?.permissionRequest),
    lastCodeLength: last?.codeBlock?.code.length ?? 0,
    externalPermissionCount: externalPermissions.length
  };
}

/** 判断是否出现了需要跟随或提示的新内容 */
export function hasNewTimelineContent(
  prev: TimelineContentSnapshot,
  next: TimelineContentSnapshot
): boolean {
  if (next.messageCount > prev.messageCount) return true;
  if (next.externalPermissionCount > prev.externalPermissionCount) return true;
  if (next.lastMessageId !== prev.lastMessageId && next.lastMessageId !== null) {
    return true;
  }
  if (next.lastTextLength > prev.lastTextLength) return true;
  if (next.lastThinkingSteps > prev.lastThinkingSteps) return true;
  if (next.lastToolCount > prev.lastToolCount) return true;
  if (!prev.hasLastPlan && next.hasLastPlan) return true;
  if (!prev.hasLastPermission && next.hasLastPermission) return true;
  if (next.lastCodeLength > prev.lastCodeLength) return true;
  return false;
}

/** 收集当前渲染的所有消息及卡片唯一标识，用于入场动画去重 */
export function collectBlockKeys(
  messages: ChatMessage[],
  externalPermissions: ExternalMcpPermissionItem[]
): string[] {
  const keys: string[] = [];
  for (const msg of messages) {
    keys.push(`msg:${msg.id}`);
    if (msg.role === 'assistant') {
      if (msg.thinking) keys.push(`thinking:${msg.id}`);
      if (msg.plan) keys.push(`plan:${msg.id}`);
      if (msg.toolCalls && msg.toolCalls.length > 0) keys.push(`tool:${msg.id}`);
      if (msg.permissionRequest) keys.push(`perm:${msg.id}`);
      if (msg.codeBlock) keys.push(`code:${msg.id}`);
    }
  }
  for (const ext of externalPermissions) {
    keys.push(`ext:${ext.requestId}`);
  }
  return keys;
}
