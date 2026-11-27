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

// 严格按 GIF89a 规范解码全部帧的调色板索引流，用于验证 LZW 位宽切换与字典重置正确性
function decodeGifFrames(bytes: Uint8Array): Array<{
  width: number;
  height: number;
  indices: number[];
  palette: Uint8Array;
}> {
  let pos = 6;
  const screenWidth = bytes[pos] | (bytes[pos + 1] << 8);
  const screenHeight = bytes[pos + 2] | (bytes[pos + 3] << 8);
  const packed = bytes[pos + 4];
  pos += 7;

  const hasGct = (packed & 0x80) !== 0;
  const gctSize = hasGct ? 1 << ((packed & 0x07) + 1) : 0;
  const gct = bytes.slice(pos, pos + gctSize * 3);
  pos += gctSize * 3;

  const frames: Array<{
    width: number;
    height: number;
    indices: number[];
    palette: Uint8Array;
  }> = [];

  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3b) break;

    if (marker === 0x21) {
      pos++; // 跳过扩展标签
      while (pos < bytes.length) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        pos += subLen;
      }
      continue;
    }

    if (marker === 0x2c) {
      const imgW = bytes[pos + 4] | (bytes[pos + 5] << 8);
      const imgH = bytes[pos + 6] | (bytes[pos + 7] << 8);
      const imgPacked = bytes[pos + 8];
      pos += 9;
      if ((imgPacked & 0x80) !== 0) {
        const lctSize = 1 << ((imgPacked & 0x07) + 1);
        pos += lctSize * 3;
      }

      const minCodeSize = bytes[pos++];
      const clearCode = 1 << minCodeSize;
      const eoiCode = clearCode + 1;

      const compressed: number[] = [];
      while (pos < bytes.length) {
        const subLen = bytes[pos++];
        if (subLen === 0) break;
        for (let i = 0; i < subLen; i++) {
          compressed.push(bytes[pos++]);
        }
      }

      let bitBuf = 0;
      let bitCnt = 0;
      let compPos = 0;
      const readBits = (n: number): number => {
        while (bitCnt < n && compPos < compressed.length) {
          bitBuf |= compressed[compPos++] << bitCnt;
          bitCnt += 8;
        }
        if (bitCnt < n) return eoiCode;
        const val = bitBuf & ((1 << n) - 1);
        bitBuf >>>= n;
        bitCnt -= n;
        return val;
      };

      let codeSize = minCodeSize + 1;
      let dict: number[][] = [];
      const reset = () => {
        dict = [];
        for (let i = 0; i < clearCode; i++) {
          dict[i] = [i];
        }
        dict[clearCode] = [];
        dict[eoiCode] = [];
        codeSize = minCodeSize + 1;
      };
      reset();

      const outIndices: number[] = [];
      let prevCode = -1;

      while (true) {
        const code = readBits(codeSize);
        if (code === eoiCode) break;
        if (code === clearCode) {
          reset();
          prevCode = -1;
          continue;
        }

        let entry: number[];
        if (code < dict.length && dict[code]) {
          entry = dict[code];
        } else if (code === dict.length && prevCode !== -1) {
          entry = [...dict[prevCode], dict[prevCode][0]];
        } else {
          throw new Error(`LZW 非法码字: code=${code}, dictLen=${dict.length}, codeSize=${codeSize}`);
        }

        for (const px of entry) {
          outIndices.push(px);
        }

        if (prevCode !== -1 && dict.length < 4096) {
          dict.push([...dict[prevCode], entry[0]]);
          if (dict.length === 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
        }
        prevCode = code;
      }

      frames.push({
        width: imgW || screenWidth,
        height: imgH || screenHeight,
        indices: outIndices,
        palette: gct
      });
    }
  }

  return frames;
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

  it('高熵图像触发 9-12 bit 位宽升级、字典重置与子块分片后可按标准 GIF89a 无损解码还原', () => {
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

    const decoded = decodeGifFrames(bytes);
    expect(decoded).toHaveLength(1);
    expect(decoded[0].indices).toHaveLength(width * height);

    // 验证解码出的全部 9216 个像素索引与调色板量化映射结果完全逐像素一致
    const { palette, indices } = decoded[0];
    for (let p = 0; p < width * height; p++) {
      const r = noisy[p * 4];
      const g = noisy[p * 4 + 1];
      const b = noisy[p * 4 + 2];
      const cubeIdx =
        Math.round((r * 5) / 255) * 36 +
        Math.round((g * 5) / 255) * 6 +
        Math.round((b * 5) / 255);
      const grayIdx = 216 + Math.round((((r + g + b) / 3) * 39) / 255);
      const distCube =
        (r - palette[cubeIdx * 3]) ** 2 +
        (g - palette[cubeIdx * 3 + 1]) ** 2 +
        (b - palette[cubeIdx * 3 + 2]) ** 2;
      const distGray =
        (r - palette[grayIdx * 3]) ** 2 +
        (g - palette[grayIdx * 3 + 1]) ** 2 +
        (b - palette[grayIdx * 3 + 2]) ** 2;
      const expectedIdx = distGray < distCube ? grayIdx : cubeIdx;
      expect(indices[p]).toBe(expectedIdx);
    }
  });

  it('跨越 511/512 码字升级边界的多尺寸高熵图像均能无差错通过标准 LZW 解码器', () => {
    for (const dim of [24, 29, 37, 45]) {
      const rgba = createNoisyGradientRgba(dim, dim);
      const bytes = encodeGif89a({
        width: dim,
        height: dim,
        frames: [{ rgba, delayCs: 12 }]
      });
      const decoded = decodeGifFrames(bytes);
      expect(decoded).toHaveLength(1);
      expect(decoded[0].indices).toHaveLength(dim * dim);
    }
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
