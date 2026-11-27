import {
  EXTENSION_GROUP_IDS_SESSION_KEY,
  type ActiveTabInfo,
  type ChatSession
} from '@gemini-chrome/shared';
import { ensureTabGroupForActiveTab, hasChromeRuntime } from '../../lib/chrome';
import { getCurrentModelGroupTitle } from './sessionMessageUtils';
import type { SessionGetFn, SessionSetFn } from './sessionTypes';

export async function validateBoundGroupsOnHydrate(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  if (typeof chrome === 'undefined' || !chrome.storage?.session) {
    return sessions;
  }

  let extensionGroupIds = new Set<number>();
  try {
    const data = await chrome.storage.session.get(EXTENSION_GROUP_IDS_SESSION_KEY);
    const raw = data?.[EXTENSION_GROUP_IDS_SESSION_KEY] as
      | { extensionGroupIds?: number[] }
      | undefined;
    if (Array.isArray(raw?.extensionGroupIds)) {
      extensionGroupIds = new Set(raw.extensionGroupIds);
    }
  } catch {
    extensionGroupIds = new Set();
  }

  let aliveGroupIds: Set<number> | null = null;
  if (chrome.tabGroups?.query) {
    try {
      const groups = await chrome.tabGroups.query({});
      aliveGroupIds = new Set(groups.map((g) => g.id));
    } catch {
      aliveGroupIds = null;
    }
  }

  return sessions.map((sess) => {
    if (sess.archived || sess.groupId === null || sess.groupId === undefined) {
      return sess;
    }
    const isExtGroup = extensionGroupIds.has(sess.groupId);
    const isAlive = aliveGroupIds === null ? true : aliveGroupIds.has(sess.groupId);
    if (!isExtGroup || !isAlive) {
      return {
        ...sess,
        archived: true,
        groupId: null
      };
    }
    return sess;
  });
}

export async function bindSessionToActiveTab(params: {
  targetSessionId: string;
  tabInfo: ActiveTabInfo;
  set: SessionSetFn;
  get: SessionGetFn;
  schedulePersist: () => void;
}): Promise<number | null> {
  const { targetSessionId, tabInfo, set, get, schedulePersist } = params;
  if (!hasChromeRuntime() || tabInfo.tabId === null) {
    return null;
  }
  const res = await ensureTabGroupForActiveTab(
    targetSessionId,
    getCurrentModelGroupTitle(),
    tabInfo.tabId
  );
  if (!res.ok || typeof res.groupId !== 'number') {
    return null;
  }
  set((state) => ({
    sessions: state.sessions.map((sess) =>
      sess.id === targetSessionId
        ? {
            ...sess,
            archived: false,
            groupId: res.groupId ?? null,
            windowId: res.windowId ?? tabInfo.windowId ?? null,
            updatedAt: Date.now()
          }
        : sess
    )
  }));
  schedulePersist();
  await get().refreshActiveTab();
  return res.groupId;
}
