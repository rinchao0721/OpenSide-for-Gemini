import type {
  BridgeToHostMessage,
  HostToBridgeMessage
} from '@gemini-chrome/shared';
import { getT } from '../../i18n/runtimeLocale';
import type { PendingRpcEntry } from './bridgeDefaults';

/**
 * 管理扩展与本地宿主之间的 RPC 请求超时与响应匹配。
 */
export class BridgeRpcManager {
  private readonly pending = new Map<string, PendingRpcEntry<HostToBridgeMessage>>();

  send<T extends HostToBridgeMessage>(params: {
    requestId: string;
    message: BridgeToHostMessage;
    timeoutMs: number;
    postToHost: (msg: BridgeToHostMessage) => boolean;
  }): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(params.requestId);
        reject(new Error(getT()('runtime.background.bridge.rpcTimeout', { requestId: params.requestId })));
      }, params.timeoutMs);

      this.pending.set(params.requestId, {
        resolve: resolve as (value: HostToBridgeMessage) => void,
        reject,
        timer
      });

      const sent = params.postToHost(params.message);
      if (!sent) {
        clearTimeout(timer);
        this.pending.delete(params.requestId);
        reject(new Error(getT()('runtime.background.bridge.rpcUnavailable')));
      }
    });
  }

  resolve(requestId: string, message: HostToBridgeMessage): void {
    const entry = this.pending.get(requestId);
    if (entry) {
      clearTimeout(entry.timer);
      this.pending.delete(requestId);
      entry.resolve(message);
    }
  }

  rejectAll(error: Error): void {
    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(reqId);
      entry.reject(error);
    }
  }
}
