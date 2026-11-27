import crypto from 'node:crypto';
import {
  BRIDGE_CHUNK_THRESHOLD_BYTES,
  type BridgeChunkFrame
} from '@gemini-chrome/shared';

// Chrome Native Messaging 单个长度前缀最大允许 16 MiB 防御上限
const DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024;
const DEFAULT_CHUNK_TTL_MS = 30_000;

export function encodeNativeFrame(message: unknown): Buffer {
  const json = JSON.stringify(message);
  if (json === undefined) {
    throw new Error('Native Messaging 帧编码失败：消息不可序列化为 JSON');
  }
  const payload = Buffer.from(json, 'utf8');
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

export interface NativeMessageReaderOptions {
  maxFrameBytes?: number;
  onMessage?: (message: unknown) => void;
  onError?: (error: Error) => void;
}

// 流式解码 Chrome Native Messaging 32-bit LE 长度前缀帧（处理拆包与粘包）
export class NativeMessageReader {
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private readonly maxFrameBytes: number;
  private readonly onMessage?: (message: unknown) => void;
  private readonly onError?: (error: Error) => void;

  constructor(options: NativeMessageReaderOptions = {}) {
    this.maxFrameBytes = options.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES;
    this.onMessage = options.onMessage;
    this.onError = options.onError;
  }

  feed(chunk: Buffer): unknown[] {
    if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
      return [];
    }

    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    const parsedMessages: unknown[] = [];

    while (this.buffer.length >= 4) {
      const frameLength = this.buffer.readUInt32LE(0);
      if (frameLength === 0 || frameLength > this.maxFrameBytes) {
        // 帧长度非法时丢弃损坏缓冲，防止后续偏移错位死循环
        this.buffer = Buffer.alloc(0);
        const err = new Error(
          `Native Messaging 帧长度越界: ${frameLength} (上限 ${this.maxFrameBytes})`
        );
        if (this.onError) {
          this.onError(err);
          break;
        }
        throw err;
      }

      const totalLength = 4 + frameLength;
      if (this.buffer.length < totalLength) {
        break;
      }

      const payloadText = this.buffer.subarray(4, totalLength).toString('utf8');
      this.buffer = this.buffer.subarray(totalLength);

      try {
        const parsed: unknown = JSON.parse(payloadText);
        parsedMessages.push(parsed);
        this.onMessage?.(parsed);
      } catch (cause) {
        const err = new Error(
          `Native Messaging JSON 解析失败: ${cause instanceof Error ? cause.message : String(cause)}`
        );
        if (this.onError) {
          this.onError(err);
        } else {
          throw err;
        }
      }
    }

    return parsedMessages;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }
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

// 超过阈值时将序列化 JSON 安全切分为多条 BridgeChunkFrame（预留 JSON 转义膨胀余量）
export function splitIntoBridgeFrames(
  message: unknown,
  thresholdBytes = BRIDGE_CHUNK_THRESHOLD_BYTES
): unknown[] {
  const rawJson = JSON.stringify(message);
  if (rawJson === undefined) {
    throw new Error('Bridge 消息分片失败：对象不可序列化为 JSON');
  }

  if (Buffer.byteLength(rawJson, 'utf8') <= thresholdBytes) {
    return [message];
  }

  const maxSliceChars = Math.max(32, Math.floor(thresholdBytes * 0.45));
  const slices: string[] = [];
  let offset = 0;

  while (offset < rawJson.length) {
    let end = Math.min(rawJson.length, offset + maxSliceChars);
    // 避免在 UTF-16 代理对中间切断
    if (end < rawJson.length) {
      const code = rawJson.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end = Math.max(offset + 1, end - 1);
      }
    }
    slices.push(rawJson.slice(offset, end));
    offset = end;
  }

  const chunkGroupId = crypto.randomUUID();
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

// 接收端分片重组器（带超时自动回收未完成分片）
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
