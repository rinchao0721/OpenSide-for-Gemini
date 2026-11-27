import type {
  ExtensionRuntimeMessage,
  ExternalMcpPermissionItem,
  PermissionDecision,
  PermissionRequest
} from '@gemini-chrome/shared';
import { SETTINGS_STORAGE_KEY } from '../../engine/securityGuard';
import { getT, initBackgroundLocale } from '../../i18n/runtimeLocale';
import {
  MCP_PERMISSION_NOTIFICATION_PREFIX,
  MCP_PERMISSION_WAIT_TIMEOUT_MS
} from './bridgeDefaults';

interface PendingMcpPermissionEntry {
  clientName: string;
  permissionRequest: PermissionRequest;
  notificationId: string;
  timer: ReturnType<typeof setTimeout>;
  resolve: (decision: PermissionDecision) => void;
}

/**
 * 管理外部 MCP 工具调用的操作授权等待队列、桌面通知与白名单持久化。
 */
export class McpPermissionManager {
  private readonly pending = new Map<string, PendingMcpPermissionEntry>();
  private readonly onBroadcast: (msg: ExtensionRuntimeMessage) => void;

  constructor(onBroadcast: (msg: ExtensionRuntimeMessage) => void) {
    this.onBroadcast = onBroadcast;
  }

  getPending(): ExternalMcpPermissionItem[] {
    return Array.from(this.pending.entries()).map(([requestId, entry]) => ({
      requestId,
      clientName: entry.clientName,
      permissionRequest: entry.permissionRequest,
      status: 'pending'
    }));
  }

  resolveDecision(requestId: string, decision: PermissionDecision): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) {
      return false;
    }
    clearTimeout(entry.timer);
    this.pending.delete(requestId);
    this.clearNotification(entry.notificationId);
    this.onBroadcast({
      type: 'MCP_PERMISSION_RESOLVED',
      requestId,
      decision
    });
    entry.resolve(decision);
    return true;
  }

  async handleNotificationClicked(notificationId: string): Promise<boolean> {
    if (!notificationId.startsWith(MCP_PERMISSION_NOTIFICATION_PREFIX)) {
      return false;
    }
    if (
      typeof chrome !== 'undefined' &&
      chrome.windows?.getLastFocused &&
      chrome.sidePanel?.open
    ) {
      const win = await chrome.windows.getLastFocused().catch(() => null);
      if (typeof win?.id === 'number') {
        await chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
      }
    }
    return true;
  }

  handleNotificationButtonClicked(
    notificationId: string,
    buttonIndex: number
  ): boolean {
    if (!notificationId.startsWith(MCP_PERMISSION_NOTIFICATION_PREFIX)) {
      return false;
    }
    const requestId = notificationId.slice(MCP_PERMISSION_NOTIFICATION_PREFIX.length);
    const decision: PermissionDecision = buttonIndex === 0 ? 'allow_once' : 'deny';
    this.resolveDecision(requestId, decision);
    return true;
  }

  waitForDecision(
    requestId: string,
    clientName: string,
    permissionRequest: PermissionRequest
  ): Promise<PermissionDecision> {
    if (this.pending.has(requestId)) {
      this.resolveDecision(requestId, 'deny');
    }
    const notificationId = `${MCP_PERMISSION_NOTIFICATION_PREFIX}${requestId}`;

    return new Promise<PermissionDecision>((resolve) => {
      const timer = setTimeout(() => {
        this.resolveDecision(requestId, 'deny');
      }, MCP_PERMISSION_WAIT_TIMEOUT_MS);

      this.pending.set(requestId, {
        clientName,
        permissionRequest,
        notificationId,
        timer,
        resolve
      });

      this.onBroadcast({
        type: 'MCP_PERMISSION_REQUEST',
        requestId,
        clientName,
        permissionRequest
      });
      void this.showNotification(notificationId, clientName, permissionRequest);
    });
  }

  async addAllowedDomainToStorage(domain: string): Promise<void> {
    const clean = domain.trim().toLowerCase().replace(/^www\./, '');
    if (!clean || typeof chrome === 'undefined' || !chrome.storage?.local) {
      return;
    }
    try {
      const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
      const raw = (stored?.[SETTINGS_STORAGE_KEY] ?? {}) as Record<string, unknown>;
      const rawSecurity =
        raw.security && typeof raw.security === 'object' && !Array.isArray(raw.security)
          ? (raw.security as Record<string, unknown>)
          : {};
      const existing = Array.isArray(rawSecurity.allowedDomains)
        ? rawSecurity.allowedDomains.filter((d): d is string => typeof d === 'string')
        : [];
      if (existing.includes(clean)) {
        return;
      }
      await chrome.storage.local.set({
        [SETTINGS_STORAGE_KEY]: {
          ...raw,
          security: {
            ...rawSecurity,
            allowedDomains: [...existing, clean]
          }
        }
      });
    } catch {
      // 忽略白名单写入异常
    }
  }

  clearAll(): void {
    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(reqId);
      this.clearNotification(entry.notificationId);
      this.onBroadcast({
        type: 'MCP_PERMISSION_RESOLVED',
        requestId: reqId,
        decision: 'deny'
      });
      entry.resolve('deny');
    }
  }

  private clearNotification(notificationId: string): void {
    if (typeof chrome === 'undefined' || !chrome.notifications?.clear) {
      return;
    }
    try {
      Promise.resolve(chrome.notifications.clear(notificationId)).catch(() => {});
    } catch {
      // 忽略通知清理异常
    }
  }

  private async showNotification(
    notificationId: string,
    clientName: string,
    permissionRequest: PermissionRequest
  ): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.notifications?.create) {
      return;
    }
    try {
      await initBackgroundLocale();
      const t = getT();
      const iconUrl = chrome.runtime?.getURL
        ? chrome.runtime.getURL('icons/icon-128.png')
        : 'icons/icon-128.png';
      const body = t('runtime.notifications.mcpPermissionBody', {
        clientName,
        domain: permissionRequest.domain,
        actionLabel: permissionRequest.actionLabel,
        targetLabel: permissionRequest.targetLabel
      });
      await chrome.notifications.create(notificationId, {
        type: 'basic',
        iconUrl,
        title: t('runtime.notifications.mcpPermissionTitle'),
        message: body.slice(0, 200),
        buttons: [
          { title: t('runtime.notifications.mcpPermissionAllowOnce') },
          { title: t('runtime.notifications.mcpPermissionReject') }
        ]
      });
    } catch {
      // 忽略通知权限或创建失败
    }
  }
}
