import { describe, expect, it, vi } from 'vitest';
import { parseSseStream } from '../sseParser';

function createChunkStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    }
  });
}

describe('parseSseStream', () => {
  it('正确解码跨 chunk 拆分的 UTF-8 多字节字符', async () => {
    const encoder = new TextEncoder();
    const raw = encoder.encode('data: {"text":"你好，世界🚀"}\n\n');
    // 故意在多字节汉字与 emoji 字节中间切分 chunk
    const splitPoints = [0, 17, 19, 24, raw.length];
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < splitPoints.length - 1; i++) {
      chunks.push(raw.slice(splitPoints[i], splitPoints[i + 1]));
    }

    const events: string[] = [];
    for await (const payload of parseSseStream(createChunkStream(chunks))) {
      events.push(payload);
    }

    expect(events).toEqual(['{"text":"你好，世界🚀"}']);
  });

  it('兼容 \\r\\n 与 \\n 换行，并支持多行 data: 字段拼接', async () => {
    const encoder = new TextEncoder();
    const part1 = encoder.encode('event: message\r\ndata: {"a":1,\r');
    const part2 = encoder.encode('\ndata: "b":2}\r\n\r\n: keepalive\n\ndata: single\n\n');

    const events: string[] = [];
    for await (const payload of parseSseStream(createChunkStream([part1, part2]))) {
      events.push(payload);
    }

    expect(events).toEqual(['{"a":1,\n"b":2}', 'single']);
  });

  it('遇到 data: [DONE] 时立即正常结束并忽略后续数据', async () => {
    const encoder = new TextEncoder();
    const stream = createChunkStream([
      encoder.encode('data: {"step":1}\n\ndata: [DONE]\n\ndata: {"step":2}\n\n')
    ]);

    const events: string[] = [];
    for await (const payload of parseSseStream(stream)) {
      events.push(payload);
    }

    expect(events).toEqual(['{"step":1}']);
    expect(stream.locked).toBe(false);
  });

  it('监听 AbortSignal 中断时取消 reader 并释放流锁', async () => {
    const encoder = new TextEncoder();
    const cancelSpy = vi.fn();
    let emitSecond: ((chunk: Uint8Array) => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: first\n\n'));
        emitSecond = (chunk) => controller.enqueue(chunk);
      },
      cancel() {
        cancelSpy();
      }
    });

    const controller = new AbortController();
    const events: string[] = [];

    for await (const payload of parseSseStream(stream, controller.signal)) {
      events.push(payload);
      controller.abort();
    }

    expect(emitSecond).not.toBeNull();
    expect(events).toEqual(['first']);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
});
