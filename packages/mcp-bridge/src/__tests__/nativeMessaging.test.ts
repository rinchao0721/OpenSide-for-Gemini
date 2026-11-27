import { describe, expect, it } from 'vitest';
import { BRIDGE_CHUNK_THRESHOLD_BYTES } from '@gemini-chrome/shared';
import {
  BridgeChunkAssembler,
  encodeNativeFrame,
  isBridgeChunkFrame,
  NativeMessageReader,
  splitIntoBridgeFrames
} from '../nativeMessaging';

describe('nativeMessaging 帧编解码与分片重组', () => {
  it('正确编解码 32-bit LE 长度前缀并处理跨 chunk 拆包与粘包', () => {
    const msg1 = { type: 'BRIDGE_HELLO', seq: 1 };
    const msg2 = { type: 'BRIDGE_GET_STATE', seq: 2, text: '中文测试载荷' };

    const frame1 = encodeNativeFrame(msg1);
    const frame2 = encodeNativeFrame(msg2);

    expect(frame1.readUInt32LE(0)).toBe(
      Buffer.byteLength(JSON.stringify(msg1), 'utf8')
    );

    const combined = Buffer.concat([frame1, frame2]);
    const received: unknown[] = [];
    const reader = new NativeMessageReader({
      onMessage: (item) => received.push(item)
    });

    // 按极小字节块喂入，覆盖帧头跨 chunk 拆包及双帧粘包场景
    for (let offset = 0; offset < combined.length; offset += 3) {
      reader.feed(combined.subarray(offset, offset + 3));
    }

    expect(received).toEqual([msg1, msg2]);
  });

  it('拦截越界帧长度防止内存溢出', () => {
    const badHeader = Buffer.alloc(4);
    badHeader.writeUInt32LE(20 * 1024 * 1024, 0);

    const reader = new NativeMessageReader({ maxFrameBytes: 1024 });
    expect(() => reader.feed(badHeader)).toThrow(/帧长度越界/);
  });

  it('小于阈值时不分片，大于 700 KiB 时自动分片并能乱序完整重组', () => {
    const smallPayload = { type: 'BRIDGE_GET_STATE', ok: true };
    const smallFrames = splitIntoBridgeFrames(smallPayload);
    expect(smallFrames).toEqual([smallPayload]);

    const bigText = 'A'.repeat(BRIDGE_CHUNK_THRESHOLD_BYTES + 120 * 1024);
    const bigPayload = {
      type: 'BRIDGE_TOOL_CALL_RESPONSE',
      requestId: 'req-big-1',
      result: {
        ok: true,
        toolName: 'computer',
        durationMs: 42,
        imageBase64: bigText
      }
    };

    const frames = splitIntoBridgeFrames(bigPayload);
    expect(frames.length).toBeGreaterThan(1);
    expect(frames.every((item) => isBridgeChunkFrame(item))).toBe(true);

    // 每片编码后的单帧长度均必须显著低于 Chrome 1 MiB 限制
    for (const frame of frames) {
      const encoded = encodeNativeFrame(frame);
      expect(encoded.length).toBeLessThan(1024 * 1024);
    }

    const assembler = new BridgeChunkAssembler();
    const reversed = [...frames].reverse();
    let reassembled: unknown = null;
    for (const frame of reversed) {
      if (isBridgeChunkFrame(frame)) {
        reassembled = assembler.push(frame);
      }
    }

    expect(reassembled).toEqual(bigPayload);
    expect(assembler.pendingGroupCount).toBe(0);
  });

  it('超时自动清理未完成的分片缓冲组', () => {
    const payload = { big: 'X'.repeat(500) };
    const frames = splitIntoBridgeFrames(payload, 120);
    expect(frames.length).toBeGreaterThan(1);

    const assembler = new BridgeChunkAssembler(1000);
    const first = frames[0];
    if (!isBridgeChunkFrame(first)) {
      throw new Error('预期为分片帧');
    }

    expect(assembler.push(first, 1000)).toBeNull();
    expect(assembler.pendingGroupCount).toBe(1);

    const removed = assembler.pruneExpired(2500);
    expect(removed).toBe(1);
    expect(assembler.pendingGroupCount).toBe(0);
  });
});
