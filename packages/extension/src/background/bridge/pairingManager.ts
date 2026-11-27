import type {
  BridgePairingRequest,
  BridgeToHostMessage
} from '@gemini-chrome/shared';
import { MAX_PAIRING_ATTEMPTS } from './bridgeDefaults';

function constantTimeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

// 宿主配对码格式为 GMC-1234，兼容小写与仅输入数字
function normalizePairCode(code: string): string {
  const upper = code.trim().toUpperCase().replace(/\s+/g, '');
  return /^\d+$/.test(upper) ? `GMC-${upper}` : upper;
}

/**
 * 管理入站客户端配对请求、配对码校验与错误次数锁定。
 */
export class BridgePairingManager {
  private readonly pendingPairings = new Map<string, BridgePairingRequest>();
  private readonly pairingFailureCounts = new Map<string, number>();
  private readonly rejectedByAttempts = new Set<string>();

  syncFromState(pairings: BridgePairingRequest[]): void {
    this.pendingPairings.clear();
    for (const pending of pairings) {
      this.pendingPairings.set(pending.requestId, pending);
    }
  }

  registerIncomingRequest(pairing: BridgePairingRequest): { alreadyPending: boolean } {
    const alreadyPending =
      this.pendingPairings.has(pairing.requestId) ||
      Array.from(this.pendingPairings.values()).some(
        (item) => item.clientName === pairing.clientName
      );
    this.pendingPairings.set(pairing.requestId, pairing);
    return { alreadyPending };
  }

  getPairingInfo(
    requestId: string | undefined,
    statePairings: BridgePairingRequest[]
  ): BridgePairingRequest | null {
    const normalizedId = requestId?.trim();
    if (!normalizedId) {
      return null;
    }
    return (
      this.pendingPairings.get(normalizedId) ??
      statePairings.find((p) => p.requestId === normalizedId) ??
      null
    );
  }

  wasRejectedForAttempts(requestId: string): boolean {
    const normalizedId = requestId.trim();
    if (!normalizedId) return false;
    return this.rejectedByAttempts.has(normalizedId);
  }

  resolveDecision(params: {
    requestId: string;
    approved: boolean;
    pairCode?: string;
    statePairings: BridgePairingRequest[];
    postToHost: (msg: BridgeToHostMessage) => boolean;
    onRemovePending: (requestId: string) => void;
  }): boolean {
    const normalizedId = params.requestId.trim();
    if (!normalizedId) {
      return false;
    }
    if (params.approved) {
      const pending = this.getPairingInfo(normalizedId, params.statePairings);
      const inputCode = normalizePairCode(params.pairCode ?? '');
      if (
        !pending ||
        !inputCode ||
        !constantTimeEqual(normalizePairCode(pending.pairCode), inputCode)
      ) {
        if (pending) {
          const nextCount = (this.pairingFailureCounts.get(normalizedId) ?? 0) + 1;
          this.pairingFailureCounts.set(normalizedId, nextCount);
          if (nextCount >= MAX_PAIRING_ATTEMPTS) {
            this.rejectedByAttempts.add(normalizedId);
            this.pairingFailureCounts.delete(normalizedId);
            params.postToHost({
              type: 'BRIDGE_PAIRING_DECISION',
              requestId: normalizedId,
              approved: false
            });
            this.pendingPairings.delete(normalizedId);
            params.onRemovePending(normalizedId);
          }
        }
        return false;
      }
    }

    this.pairingFailureCounts.delete(normalizedId);
    this.rejectedByAttempts.delete(normalizedId);
    const sent = params.postToHost({
      type: 'BRIDGE_PAIRING_DECISION',
      requestId: normalizedId,
      approved: params.approved
    });
    if (sent) {
      this.pendingPairings.delete(normalizedId);
      params.onRemovePending(normalizedId);
    }
    return sent;
  }

  clear(): void {
    this.pendingPairings.clear();
    this.pairingFailureCounts.clear();
    this.rejectedByAttempts.clear();
  }
}
