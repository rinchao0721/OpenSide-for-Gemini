import type {
  BrowserToolName,
  ToolDefinition,
  ToolErrorCode,
  ToolExecutionRequest,
  ToolExecutionResult
} from '@gemini-chrome/shared';
import { EngineError } from './cdpManager';
import {
  checkUrlAccess,
  evaluateToolPermission,
  extractDomain,
  loadSecurityAndProfile,
  withFullAccessBypass,
  redirectTabToBlocked
} from './securityGuard';
import { tabGroupManager } from './tabGroupManager';
import { interactionTools } from './tools/interactionTools';
import { metaTools } from './tools/metaTools';
import { perceptionTools } from './tools/perceptionTools';
import { tabTools } from './tools/tabTools';
import type { RegisteredTool, ToolExecutionContext } from './tools/types';

export class ToolRegistry {
  private tools = new Map<BrowserToolName, RegisteredTool>();
  private activeControllers = new Map<string, Set<AbortController>>();

  constructor(initialTools: RegisteredTool[]) {
    for (const tool of initialTools) {
      if (this.tools.has(tool.definition.name)) {
        throw new Error(`重复注册工具: ${tool.definition.name}`);
      }
      this.tools.set(tool.definition.name, tool);
    }
  }

  getToolCount(): number {
    return this.tools.size;
  }

  listToolDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map((t) => t.definition);
  }

  getToolDefinition(name: BrowserToolName): ToolDefinition | undefined {
    return this.tools.get(name)?.definition;
  }

  private trackController(sessionId: string, controller: AbortController): () => void {
    let set = this.activeControllers.get(sessionId);
    if (!set) {
      set = new Set();
      this.activeControllers.set(sessionId, set);
    }
    set.add(controller);
    return () => {
      const current = this.activeControllers.get(sessionId);
      if (!current) return;
      current.delete(controller);
      if (current.size === 0) {
        this.activeControllers.delete(sessionId);
      }
    };
  }

  abortSession(sessionId: string): number {
    const set = this.activeControllers.get(sessionId);
    if (!set) return 0;
    let count = 0;
    for (const ctrl of set) {
      if (!ctrl.signal.aborted) {
        ctrl.abort();
        count++;
      }
    }
    return count;
  }

  abortAll(): number {
    let count = 0;
    for (const sessionId of Array.from(this.activeControllers.keys())) {
      count += this.abortSession(sessionId);
    }
    return count;
  }

  async executeTool(
    request: ToolExecutionRequest,
    externalSignal?: AbortSignal
  ): Promise<ToolExecutionResult> {
    const startedAt = Date.now();
    const registered = this.tools.get(request.toolName);
    if (!registered) {
      return {
        ok: false,
        toolName: request.toolName,
        durationMs: Date.now() - startedAt,
        errorCode: 'NOT_IMPLEMENTED',
        error: `未注册的浏览器工具: ${request.toolName}`
      };
    }

    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const untrack = this.trackController(request.sessionId, controller);

    try {
      if (controller.signal.aborted) {
        return {
          ok: false,
          toolName: request.toolName,
          durationMs: Date.now() - startedAt,
          errorCode: 'ABORTED',
          error: '任务已被用户中断'
        };
      }

      const loaded = await loadSecurityAndProfile();
      const activeProfile = loaded.activeProfile;
      const security =
        activeProfile.permissionMode === 'full'
          ? withFullAccessBypass(loaded.security)
          : loaded.security;
      const input = request.input ?? {};
      const explicitTabId =
        typeof request.tabId === 'number'
          ? request.tabId
          : typeof input.tabId === 'number'
            ? input.tabId
            : undefined;

      let resolvedTabId: number | undefined = explicitTabId;
      let targetUrl = '';

      if (registered.requiresTab) {
        const tab = await tabGroupManager.resolveTargetTab(
          request.sessionId,
          explicitTabId
        );
        resolvedTabId = tab.id;
        targetUrl = tab.url ?? tab.pendingUrl ?? '';
      } else if (typeof explicitTabId === 'number' && typeof chrome !== 'undefined' && chrome.tabs?.get) {
        const tab = await chrome.tabs.get(explicitTabId).catch(() => null);
        targetUrl = tab?.url ?? '';
      }

      // navigate 即使在 skipPermissionCheck 下也必须执行本地硬拦截校验
      if (request.toolName === 'navigate') {
        const rawUrl = typeof input.url === 'string' ? input.url.trim() : '';
        const normalized = /^[a-z][a-z0-9+.-]*:/i.test(rawUrl)
          ? rawUrl
          : rawUrl
            ? `https://${rawUrl}`
            : '';
        if (normalized) {
          const access = checkUrlAccess(normalized, security);
          if (!access.allowed) {
            if (access.reason === 'blocked' && typeof resolvedTabId === 'number') {
              await redirectTabToBlocked(resolvedTabId, normalized, access.matchedRule);
            }
            return {
              ok: false,
              toolName: request.toolName,
              tabId: resolvedTabId,
              durationMs: Date.now() - startedAt,
              errorCode: access.reason === 'blocked' ? 'DOMAIN_BLOCKED' : 'RESTRICTED_URL',
              blockedDomain: access.domain || extractDomain(normalized),
              error:
                access.reason === 'blocked'
                  ? `目标域名命中本地黑名单规则 (${access.matchedRule ?? access.domain})`
                  : `目标页面属于受限浏览器协议，禁止访问: ${normalized}`
            };
          }
        }
      }

      const evaluated = evaluateToolPermission(
        request.toolName,
        input,
        targetUrl,
        activeProfile,
        security
      );

      // 硬黑名单与受限协议不受 skipPermissionCheck 跳过，始终强制拦截
      if (evaluated.decision === 'block') {
        return {
          ok: false,
          toolName: request.toolName,
          tabId: resolvedTabId,
          durationMs: Date.now() - startedAt,
          errorCode:
            evaluated.blockReason === 'restricted' ? 'RESTRICTED_URL' : 'DOMAIN_BLOCKED',
          blockedDomain: extractDomain(targetUrl) || targetUrl,
          error:
            evaluated.blockReason === 'restricted'
              ? `受限浏览器页面禁止执行自动化操作: ${targetUrl}`
              : `当前域名命中本地安全黑名单 (${evaluated.matchedRule ?? targetUrl})`
        };
      }

      if (!request.skipPermissionCheck && evaluated.decision === 'ask') {
        return {
          ok: false,
          toolName: request.toolName,
          tabId: resolvedTabId,
          durationMs: Date.now() - startedAt,
          errorCode: 'PERMISSION_REQUIRED',
          permissionRequest: evaluated.permissionRequest,
          error: `工具 ${request.toolName} 需要用户授权确认`
        };
      }

      const ctx: ToolExecutionContext = {
        sessionId: request.sessionId,
        tabId: resolvedTabId,
        signal: controller.signal,
        security,
        profile: activeProfile,
        executeSubTool: (subName, subInput, overrideTabId) =>
          this.executeTool(
            {
              toolName: subName,
              input: subInput,
              tabId: overrideTabId ?? resolvedTabId,
              sessionId: request.sessionId,
              skipPermissionCheck: request.skipPermissionCheck
            },
            controller.signal
          )
      };

      const payload = await registered.execute(input, ctx);
      if (controller.signal.aborted) {
        return {
          ok: false,
          toolName: request.toolName,
          tabId: payload.tabId ?? resolvedTabId,
          durationMs: Date.now() - startedAt,
          errorCode: 'ABORTED',
          error: '任务已被用户中断'
        };
      }

      return {
        ok: true,
        toolName: request.toolName,
        tabId: payload.tabId ?? resolvedTabId,
        durationMs: Date.now() - startedAt,
        text: payload.text,
        data: payload.data,
        imageBase64: payload.imageBase64,
        imageMimeType: payload.imageMimeType
      };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      if (
        controller.signal.aborted ||
        (err instanceof Error && err.message === '__ENGINE_ABORTED__')
      ) {
        return {
          ok: false,
          toolName: request.toolName,
          durationMs,
          errorCode: 'ABORTED',
          error: '任务已被用户中断'
        };
      }
      if (err instanceof EngineError) {
        return {
          ok: false,
          toolName: request.toolName,
          durationMs,
          errorCode: err.code,
          error: err.message
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      const code: ToolErrorCode = 'UNKNOWN';
      return {
        ok: false,
        toolName: request.toolName,
        durationMs,
        errorCode: code,
        error: message
      };
    } finally {
      untrack();
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}

export const ALL_ENGINE_TOOLS: RegisteredTool[] = [
  ...perceptionTools,
  ...interactionTools,
  ...tabTools,
  ...metaTools
];

export const toolRegistry = new ToolRegistry(ALL_ENGINE_TOOLS);
