import { describe, expect, it } from 'vitest';
import { encodeGif89a } from '../gifEncoder';

function createSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

function createNoisyGradientRgba(width: number, height: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      buf[idx] = (x * 17 + y * 31) % 256;
      buf[idx + 1] = (x * 53 + y * 13) % 256;
      buf[idx + 2] = (x * 97 + y * 43) % 256;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

function indexOfSubsequence(haystack: Uint8Array, needle: number[]): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

describe('gifEncoder', () => {
  it('生成标准 GIF89a 文件头、NETSCAPE2.0 循环扩展、多帧图像块与 0x3B 结束符', () => {
    const width = 16;
    const height = 12;
    const frame1 = createSolidRgba(width, height, 26, 115, 232);
    const frame2 = createSolidRgba(width, height, 240, 244, 249);

    const bytes = encodeGif89a({
      width,
      height,
      loopCount: 0,
      frames: [
        { rgba: frame1, delayCs: 1 }, // 会被钳制到最小 2
        { rgba: frame2, delayCs: 45 }
      ]
    });

    // GIF89a 文件头
    const header = String.fromCharCode(...bytes.slice(0, 6));
    expect(header).toBe('GIF89a');

    // Logical Screen Descriptor 宽高与 256 色 GCT 标志 (0xF7)
    expect(bytes[6] | (bytes[7] << 8)).toBe(width);
    expect(bytes[8] | (bytes[9] << 8)).toBe(height);
    expect(bytes[10]).toBe(0xf7);

    // NETSCAPE2.0 应用扩展块
    const netscapeSig = Array.from('NETSCAPE2.0').map((c) => c.charCodeAt(0));
    expect(indexOfSubsequence(bytes, netscapeSig)).toBeGreaterThan(13 + 768);

    // Graphic Control Extension (0x21 0xF9 0x04) 至少出现 2 次（对应 2 帧）
    let gceCount = 0;
    let firstDelayCs = -1;
    for (let i = 0; i < bytes.length - 6; i++) {
      if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 0x04) {
        if (firstDelayCs === -1) {
          firstDelayCs = bytes[i + 4] | (bytes[i + 5] << 8);
        }
        gceCount++;
      }
    }
    expect(gceCount).toBe(2);
    expect(firstDelayCs).toBe(2);

    // 结尾符 0x3B
    expect(bytes[bytes.length - 1]).toBe(0x3b);
  });

  it('高熵图像触发 12-bit LZW 字典重置与 255 字节子块分片时仍可正常闭环输出', () => {
    const width = 96;
    const height = 96;
    const noisy = createNoisyGradientRgba(width, height);
    const bytes = encodeGif89a({
      width,
      height,
      frames: [{ rgba: noisy, delayCs: 20 }]
    });

    expect(String.fromCharCode(...bytes.slice(0, 6))).toBe('GIF89a');
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it('无效尺寸或空帧列表会抛出明确错误', () => {
    expect(() =>
      encodeGif89a({ width: 0, height: 10, frames: [] })
    ).toThrow();
    expect(() =>
      encodeGif89a({
        width: 4,
        height: 4,
        frames: [{ rgba: new Uint8ClampedArray(8), delayCs: 10 }]
      })
    ).toThrow();
  });
});
