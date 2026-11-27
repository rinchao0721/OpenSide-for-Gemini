import type {
  BridgeRuntimeState,
  BridgeToHostMessage,
  CliStreamChunkEvent
} from '@gemini-chrome/shared';
import { NATIVE_PERMISSION_REQUIRED_ERROR } from './bridgeDefaults';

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
            error: NATIVE_PERMISSION_REQUIRED_ERROR
          });
          return;
        }
        if (!params.hasPort()) {
          onEvent({
            runId: req.runId,
            kind: 'error',
            error:
              params.getLastError() ||
              '本地 Native Messaging 宿主未连接，请先运行宿主安装脚本并重载扩展'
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
          error: NATIVE_PERMISSION_REQUIRED_ERROR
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
          error: reason || '本地 Native Messaging 宿主意外断开，CLI 执行已终止'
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
        error: '向本地宿主发送 CLI 启动指令失败'
      });
    }
  }
}
