import { describe, expect, it } from 'vitest';
import type { ChatMessage, ExternalMcpPermissionItem } from '@gemini-chrome/shared';
import {
  BOTTOM_THRESHOLD_PX,
  buildContentSnapshot,
  collectBlockKeys,
  hasNewTimelineContent,
  INITIAL_TIMELINE_SCROLL_STATE,
  isNearBottom,
  isScrollable,
  reduceTimelineScrollState
} from '../timelineScrollState';

describe('isNearBottom', () => {
  it('在阈值范围内判定为贴底', () => {
    expect(
      isNearBottom({ scrollTop: 500, clientHeight: 400, scrollHeight: 900 })
    ).toBe(true);
    expect(
      isNearBottom({
        scrollTop: 500 - BOTTOM_THRESHOLD_PX,
        clientHeight: 400,
        scrollHeight: 900
      })
    ).toBe(true);
  });

  it('超出阈值判定为离开底部', () => {
    expect(
      isNearBottom({
        scrollTop: 500 - BOTTOM_THRESHOLD_PX - 1,
        clientHeight: 400,
        scrollHeight: 900
      })
    ).toBe(false);
  });

  it('内容不足一屏时判定为贴底且不可滚动', () => {
    const metrics = { scrollTop: 0, clientHeight: 400, scrollHeight: 320 };
    expect(isNearBottom(metrics)).toBe(true);
    expect(isScrollable(metrics)).toBe(false);
  });
});

describe('reduceTimelineScrollState', () => {
  it('用户主动上滑立即解除跟随并显示按钮（无新内容不带圆点）', () => {
    const next = reduceTimelineScrollState(INITIAL_TIMELINE_SCROLL_STATE, {
      type: 'USER_SCROLL_UP',
      canScroll: true
    });
    expect(next).toEqual({
      isFollowing: false,
      hasUnreadContent: false,
      showScrollButton: true
    });
  });

  it('不可滚动时上滑不显示按钮', () => {
    const next = reduceTimelineScrollState(INITIAL_TIMELINE_SCROLL_STATE, {
      type: 'USER_SCROLL_UP',
      canScroll: false
    });
    expect(next).toEqual(INITIAL_TIMELINE_SCROLL_STATE);
  });

  it('程序滚动触发的 scroll 事件不解除跟随', () => {
    const next = reduceTimelineScrollState(INITIAL_TIMELINE_SCROLL_STATE, {
      type: 'SCROLL_POSITION_CHANGED',
      atBottom: false,
      canScroll: true,
      isProgrammatic: true
    });
    expect(next).toEqual(INITIAL_TIMELINE_SCROLL_STATE);
  });

  it('非跟随状态下新内容到达点亮未读圆点', () => {
    const away = reduceTimelineScrollState(INITIAL_TIMELINE_SCROLL_STATE, {
      type: 'USER_SCROLL_UP',
      canScroll: true
    });
    const withNew = reduceTimelineScrollState(away, {
      type: 'NEW_CONTENT_ARRIVED'
    });
    expect(withNew).toEqual({
      isFollowing: false,
      hasUnreadContent: true,
      showScrollButton: true
    });
  });

  it('用户滑回底部阈值内自动恢复跟随并清除提示', () => {
    const unread = {
      isFollowing: false,
      hasUnreadContent: true,
      showScrollButton: true
    };
    const back = reduceTimelineScrollState(unread, {
      type: 'SCROLL_POSITION_CHANGED',
      atBottom: true,
      canScroll: true,
      isProgrammatic: false
    });
    expect(back).toEqual(INITIAL_TIMELINE_SCROLL_STATE);
  });

  it('发送消息或切换会话强制重置为贴底跟随', () => {
    const unread = {
      isFollowing: false,
      hasUnreadContent: true,
      showScrollButton: true
    };
    expect(
      reduceTimelineScrollState(unread, { type: 'FORCE_SCROLL_TO_BOTTOM' })
    ).toEqual(INITIAL_TIMELINE_SCROLL_STATE);
    expect(
      reduceTimelineScrollState(unread, { type: 'RESET_FOR_SESSION' })
    ).toEqual(INITIAL_TIMELINE_SCROLL_STATE);
  });
});

describe('hasNewTimelineContent & collectBlockKeys', () => {
  it('识别流式输出、新增工具调用与外部权限卡片，忽略局部状态更新', () => {
    const baseMsg: ChatMessage = {
      id: 'm1',
      role: 'assistant',
      text: '你好',
      createdAt: 1
    };
    const snap1 = buildContentSnapshot([baseMsg], []);

    // 流式文本增长 -> 新内容
    const snap2 = buildContentSnapshot(
      [{ ...baseMsg, text: '你好，世界' }],
      []
    );
    expect(hasNewTimelineContent(snap1, snap2)).toBe(true);

    // 文本不变、无新增块 -> 不算新内容
    const snapSame = buildContentSnapshot(
      [{ ...baseMsg, text: '你好，世界' }],
      []
    );
    expect(hasNewTimelineContent(snap2, snapSame)).toBe(false);

    // 新增外部权限请求 -> 新内容
    const ext: ExternalMcpPermissionItem = {
      requestId: 'req-1',
      clientName: 'MCP',
      status: 'pending',
      permissionRequest: {
        id: 'p1',
        domain: 'example.com',
        actionLabel: 'Click',
        targetLabel: 'button',
        riskLevel: 'normal',
        status: 'pending'
      }
    };
    const snapExt = buildContentSnapshot([{ ...baseMsg, text: '你好，世界' }], [ext]);
    expect(hasNewTimelineContent(snap2, snapExt)).toBe(true);
    expect(collectBlockKeys([baseMsg], [ext])).toEqual(['msg:m1', 'ext:req-1']);
  });
});
