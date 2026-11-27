import {
  BRIDGE_CHUNK_THRESHOLD_BYTES,
  type BridgeChunkFrame
} from '@gemini-chrome/shared';

const DEFAULT_CHUNK_TTL_MS = 30_000;
const utf8Encoder = new TextEncoder();

export function generateUniqueId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function isBridgeChunkFrame(value: unknown): value is BridgeChunkFrame {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    obj.kind === 'bridge_chunk' &&
    typeof obj.chunkGroupId === 'string' &&
    typeof obj.index === 'number' &&
    Number.isInteger(obj.index) &&
    typeof obj.total === 'number' &&
    Number.isInteger(obj.total) &&
    typeof obj.payload === 'string'
  );
}

/**
 * 超过 Chrome Native Messaging 单帧安全阈值时拆分为 BridgeChunkFrame 序列（零 Node 依赖）。
 */
export function splitIntoBridgeFrames(
  message: unknown,
  thresholdBytes = BRIDGE_CHUNK_THRESHOLD_BYTES
): unknown[] {
  const rawJson = JSON.stringify(message);
  if (rawJson === undefined) {
    throw new Error('Bridge 消息分片失败：对象不可序列化为 JSON');
  }

  if (utf8Encoder.encode(rawJson).byteLength <= thresholdBytes) {
    return [message];
  }

  const maxSliceChars = Math.max(32, Math.floor(thresholdBytes * 0.45));
  const slices: string[] = [];
  let offset = 0;

  while (offset < rawJson.length) {
    let end = Math.min(rawJson.length, offset + maxSliceChars);
    // 避免切断 UTF-16 代理对
    if (end < rawJson.length) {
      const code = rawJson.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end = Math.max(offset + 1, end - 1);
      }
    }
    slices.push(rawJson.slice(offset, end));
    offset = end;
  }

  const chunkGroupId = generateUniqueId('chunk');
  const total = slices.length;

  return slices.map(
    (payload, index): BridgeChunkFrame => ({
      kind: 'bridge_chunk',
      chunkGroupId,
      index,
      total,
      payload
    })
  );
}

interface ChunkGroupBuffer {
  total: number;
  parts: Array<string | undefined>;
  received: number;
  updatedAt: number;
}

/**
 * 入站分片重组器（带 30 秒 TTL 过期回收）。
 */
export class BridgeChunkAssembler {
  private readonly groups = new Map<string, ChunkGroupBuffer>();
  private readonly ttlMs: number;

  constructor(ttlMs = DEFAULT_CHUNK_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  get pendingGroupCount(): number {
    return this.groups.size;
  }

  pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [groupId, group] of this.groups.entries()) {
      if (now - group.updatedAt > this.ttlMs) {
        this.groups.delete(groupId);
        removed += 1;
      }
    }
    return removed;
  }

  push(frame: BridgeChunkFrame, now = Date.now()): unknown | null {
    this.pruneExpired(now);

    if (
      frame.total <= 0 ||
      frame.index < 0 ||
      frame.index >= frame.total ||
      !frame.chunkGroupId
    ) {
      throw new Error(
        `无效的分片帧参数: group=${frame.chunkGroupId}, index=${frame.index}, total=${frame.total}`
      );
    }

    let group = this.groups.get(frame.chunkGroupId);
    if (!group) {
      group = {
        total: frame.total,
        parts: new Array<string | undefined>(frame.total),
        received: 0,
        updatedAt: now
      };
      this.groups.set(frame.chunkGroupId, group);
    } else if (group.total !== frame.total) {
      this.groups.delete(frame.chunkGroupId);
      throw new Error(
        `分片总数不一致: group=${frame.chunkGroupId}, expected=${group.total}, actual=${frame.total}`
      );
    }

    if (group.parts[frame.index] === undefined) {
      group.received += 1;
    }
    group.parts[frame.index] = frame.payload;
    group.updatedAt = now;

    if (group.received < group.total) {
      return null;
    }

    this.groups.delete(frame.chunkGroupId);
    const fullJson = group.parts.join('');
    return JSON.parse(fullJson) as unknown;
  }

  process(message: unknown, now = Date.now()): unknown | null {
    if (isBridgeChunkFrame(message)) {
      return this.push(message, now);
    }
    this.pruneExpired(now);
    return message;
  }

  clear(): void {
    this.groups.clear();
  }
}
