/**
 * 解析标准 Server-Sent Events (SSE) 字节流，按事件边界逐条产出 data 载荷。
 * 支持跨 chunk UTF-8 多字节字符、\r\n 与 \n 换行、多行 data: 拼接及 AbortSignal 中断。
 */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<string> {
  if (signal?.aborted) {
    await stream.cancel().catch(() => {});
    return;
  }

  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let dataLines: string[] = [];
  let finished = false;

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const processLine = (rawLine: string): { done: boolean; eventPayload?: string } => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    if (line === '') {
      if (dataLines.length === 0) {
        return { done: false };
      }
      const payload = dataLines.join('\n');
      dataLines = [];
      if (payload.trim() === '[DONE]') {
        return { done: true };
      }
      return { done: false, eventPayload: payload };
    }

    if (line.startsWith(':')) {
      return { done: false };
    }

    if (line.startsWith('data:')) {
      let value = line.slice(5);
      if (value.startsWith(' ')) {
        value = value.slice(1);
      }
      if (dataLines.length === 0 && value.trim() === '[DONE]') {
        return { done: true };
      }
      dataLines.push(value);
    }

    return { done: false };
  };

  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        const result = processLine(line);
        if (result.done) {
          finished = true;
          await reader.cancel().catch(() => {});
          return;
        }
        if (result.eventPayload !== undefined) {
          yield result.eventPayload;
        }
        if (signal?.aborted) {
          return;
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }

    if (signal?.aborted) {
      return;
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      const trailingLines = buffer.split('\n');
      for (const trailingLine of trailingLines) {
        const result = processLine(trailingLine);
        if (result.done) {
          return;
        }
        if (result.eventPayload !== undefined) {
          yield result.eventPayload;
        }
      }
    }

    if (dataLines.length > 0) {
      const remainingPayload = dataLines.join('\n');
      dataLines = [];
      if (remainingPayload.trim() !== '[DONE]') {
        yield remainingPayload;
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      return;
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (!finished) {
      await reader.cancel().catch(() => {});
    }
    try {
      reader.releaseLock();
    } catch {
      // 忽略锁已释放的场景
    }
  }
}
