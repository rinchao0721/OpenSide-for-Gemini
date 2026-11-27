import { afterEach, describe, expect, it, vi } from 'vitest';
import * as chromeLib from '../../lib/chrome';
import { useSessionStore } from '../sessionStore';

describe('sessionStore 纯净会话与截屏边界', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('初始默认会话与 createNewSession 均返回空白消息列表', () => {
    const initial = useSessionStore.getState();
    expect(initial.sessions).toHaveLength(1);
    expect(initial.sessions[0].id).toBe('session-default');
    expect(initial.sessions[0].messages).toEqual([]);

    initial.createNewSession();
    const afterCreate = useSessionStore.getState();
    const active = afterCreate.sessions.find(
      (s) => s.id === afterCreate.activeSessionId
    );
    expect(active).toBeDefined();
    expect(active?.messages).toEqual([]);
  });

  it('capturePageAttachment 在受限页面或非扩展环境不应注入假截图', async () => {
    vi.spyOn(chromeLib, 'getActiveTabInfo').mockResolvedValue({
      tabId: 1,
      url: 'chrome://settings',
      domain: 'settings',
      title: '设置',
      injectable: false
    });

    await useSessionStore.getState().capturePageAttachment();
    const state = useSessionStore.getState();
    expect(state.attachments).toEqual([]);
    expect(state.toastMessage).toBe('当前页面受限或暂不支持截屏，无法附加截图');
  });
});
