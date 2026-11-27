import type {
  BridgeRuntimeState,
  BridgeToHostMessage,
  CliStreamChunkEvent
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import { getNativePermissionRequiredError } from './bridgeDefaults';

export interface CliRunStartRequest {
  runId: string;
  modelId: string;
  prompt: string;
  systemPrompt?: string;
}

/**
 * 管理本地 Gemini CLI 流式执行监听、待建连启动队列与中止状态。
 */
export class CliRunManager {
  private readonly listeners = new Map<
    string,
    (event: CliStreamChunkEvent) => void
  >();
  private readonly pendingStarts = new Set<string>();
  private readonly abortedPendingRuns = new Set<string>();

  startRun(params: {
    req: CliRunStartRequest;
    onEvent: (event: CliStreamChunkEvent) => void;
    hasPort: () => boolean;
    getLastError: () => string | undefined;
    syncPermissionAndConnect: () => Promise<BridgeRuntimeState>;
    postToHost: (msg: BridgeToHostMessage) => boolean;
  }): void {
    const { req, onEvent } = params;
    if (params.hasPort()) {
      this.dispatchStart(req, onEvent, params.postToHost);
      return;
    }

    this.abortedPendingRuns.delete(req.runId);
    this.pendingStarts.add(req.runId);

    void params
      .syncPermissionAndConnect()
      .then((state) => {
        this.pendingStarts.delete(req.runId);
        if (this.abortedPendingRuns.delete(req.runId)) {
          return;
        }
        if (!state.nativePermissionGranted) {
          onEvent({
            runId: req.runId,
            kind: 'error',
            error: getNativePermissionRequiredError()
          });
          return;
        }
        if (!params.hasPort()) {
          onEvent({
            runId: req.runId,
            kind: 'error',
            error:
              params.getLastError() ||
              getT()('runtime.background.bridge.cliHostNotConnected')
          });
          return;
        }
        this.dispatchStart(req, onEvent, params.postToHost);
      })
      .catch(() => {
        this.pendingStarts.delete(req.runId);
        if (this.abortedPendingRuns.delete(req.runId)) {
          return;
        }
        onEvent({
          runId: req.runId,
          kind: 'error',
          error: getNativePermissionRequiredError()
        });
      });
  }

  abortRun(
    runId: string,
    hasPort: boolean,
    postToHost: (msg: BridgeToHostMessage) => boolean
  ): void {
    this.listeners.delete(runId);
    if (this.pendingStarts.has(runId)) {
      this.abortedPendingRuns.add(runId);
    }
    if (!hasPort) return;
    postToHost({
      type: 'CLI_RUN_ABORT',
      runId
    });
  }

  handleStreamEvent(event: CliStreamChunkEvent): void {
    const listener = this.listeners.get(event.runId);
    if (listener) {
      listener(event);
      if (event.kind === 'done' || event.kind === 'error') {
        this.listeners.delete(event.runId);
      }
    }
  }

  clearOnDisconnect(reason?: string): void {
    this.pendingStarts.clear();
    this.abortedPendingRuns.clear();
    for (const [runId, listener] of this.listeners.entries()) {
      this.listeners.delete(runId);
      try {
        listener({
          runId,
          kind: 'error',
          error: reason || getT()('runtime.background.bridge.cliHostUnexpectedDisconnect')
        });
      } catch {
        // 忽略通知异常
      }
    }
  }

  private dispatchStart(
    req: CliRunStartRequest,
    onEvent: (event: CliStreamChunkEvent) => void,
    postToHost: (msg: BridgeToHostMessage) => boolean
  ): void {
    this.listeners.set(req.runId, onEvent);
    const sent = postToHost({
      type: 'CLI_RUN_START',
      runId: req.runId,
      modelId: req.modelId,
      prompt: req.prompt,
      systemPrompt: req.systemPrompt
    });
    if (!sent) {
      this.listeners.delete(req.runId);
      onEvent({
        runId: req.runId,
        kind: 'error',
        error: getT()('runtime.background.bridge.cliStartFailed')
      });
    }
  }
}
