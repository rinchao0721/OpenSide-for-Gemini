import { getT } from '../i18n/runtimeLocale';

export interface GifFrameInput {
  rgba: Uint8ClampedArray | Uint8Array;
  delayCs: number;
}

export interface EncodeGifOptions {
  width: number;
  height: number;
  frames: GifFrameInput[];
  loopCount?: number;
}

const PALETTE_SIZE = 256;
const LZW_MIN_CODE_SIZE = 8;
const CLEAR_CODE = 256;
const EOI_CODE = 257;
const MAX_DICT_SIZE = 4096;
const MAX_SUB_BLOCK_SIZE = 255;

// 生成确定性 256 色全局调色板：6×6×6 Web-Safe 216 色 + 40 级灰度梯度
function createDeterministicPalette(): {
  tableBytes: Uint8Array;
  paletteR: Uint8Array;
  paletteG: Uint8Array;
  paletteB: Uint8Array;
} {
  const tableBytes = new Uint8Array(PALETTE_SIZE * 3);
  const paletteR = new Uint8Array(PALETTE_SIZE);
  const paletteG = new Uint8Array(PALETTE_SIZE);
  const paletteB = new Uint8Array(PALETTE_SIZE);

  let idx = 0;
  for (let ri = 0; ri < 6; ri++) {
    const r = Math.round(ri * 51);
    for (let gi = 0; gi < 6; gi++) {
      const g = Math.round(gi * 51);
      for (let bi = 0; bi < 6; bi++) {
        const b = Math.round(bi * 51);
        paletteR[idx] = r;
        paletteG[idx] = g;
        paletteB[idx] = b;
        tableBytes[idx * 3] = r;
        tableBytes[idx * 3 + 1] = g;
        tableBytes[idx * 3 + 2] = b;
        idx++;
      }
    }
  }

  for (let i = 0; i < 40; i++) {
    const v = Math.round((i * 255) / 39);
    paletteR[idx] = v;
    paletteG[idx] = v;
    paletteB[idx] = v;
    tableBytes[idx * 3] = v;
    tableBytes[idx * 3 + 1] = v;
    tableBytes[idx * 3 + 2] = v;
    idx++;
  }

  return { tableBytes, paletteR, paletteG, paletteB };
}

const DETERMINISTIC_PALETTE = createDeterministicPalette();

function mapRgbaToIndices(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelCount: number
): Uint8Array {
  const { paletteR, paletteG, paletteB } = DETERMINISTIC_PALETTE;
  const indices = new Uint8Array(pixelCount);

  for (let p = 0; p < pixelCount; p++) {
    const offset = p * 4;
    const r = rgba[offset] ?? 0;
    const g = rgba[offset + 1] ?? 0;
    const b = rgba[offset + 2] ?? 0;

    const ri = Math.round((r * 5) / 255);
    const gi = Math.round((g * 5) / 255);
    const bi = Math.round((b * 5) / 255);
    const cubeIdx = ri * 36 + gi * 6 + bi;

    const drC = r - paletteR[cubeIdx];
    const dgC = g - paletteG[cubeIdx];
    const dbC = b - paletteB[cubeIdx];
    const distCube = drC * drC + dgC * dgC + dbC * dbC;

    const grayStep = Math.round((((r + g + b) / 3) * 39) / 255);
    const grayIdx = 216 + grayStep;
    const drG = r - paletteR[grayIdx];
    const dgG = g - paletteG[grayIdx];
    const dbG = b - paletteB[grayIdx];
    const distGray = drG * drG + dgG * dgG + dbG * dbG;

    indices[p] = distGray < distCube ? grayIdx : cubeIdx;
  }

  return indices;
}

// 复用连续字典数组加速 LZW 查找：key = (prefix << 8) | suffix
const LZW_DICT_SLOTS = MAX_DICT_SIZE * 256;

function encodeLzwImageData(
  indices: Uint8Array,
  dictTable: Int32Array
): number[] {
  const out: number[] = [];
  const subBlock = new Uint8Array(MAX_SUB_BLOCK_SIZE);
  let subLen = 0;

  let bitBuffer = 0;
  let bitCount = 0;
  let codeSize = LZW_MIN_CODE_SIZE + 1;
  let nextCode = EOI_CODE + 1;

  const flushSubBlock = () => {
    if (subLen === 0) return;
    out.push(subLen);
    for (let i = 0; i < subLen; i++) {
      out.push(subBlock[i]);
    }
    subLen = 0;
  };

  const writeByte = (byteVal: number) => {
    subBlock[subLen++] = byteVal & 0xff;
    if (subLen === MAX_SUB_BLOCK_SIZE) {
      flushSubBlock();
    }
  };

  const emitCode = (code: number) => {
    bitBuffer |= (code << bitCount);
    bitCount += codeSize;
    while (bitCount >= 8) {
      writeByte(bitBuffer & 0xff);
      bitBuffer >>>= 8;
      bitCount -= 8;
    }
  };

  const resetDictionary = () => {
    dictTable.fill(-1);
    codeSize = LZW_MIN_CODE_SIZE + 1;
    nextCode = EOI_CODE + 1;
  };

  resetDictionary();
  emitCode(CLEAR_CODE);

  if (indices.length > 0) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const dictKey = (prefix << 8) | k;
      const hit = dictTable[dictKey];
      if (hit !== -1) {
        prefix = hit;
        continue;
      }

      emitCode(prefix);
      // 标准 GIF 解码器比编码器晚一步写入字典，须在发出当前 prefix 后再同步升级位宽
      if (nextCode === 1 << codeSize && codeSize < 12) {
        codeSize++;
      }

      if (nextCode < MAX_DICT_SIZE) {
        dictTable[dictKey] = nextCode;
        nextCode++;
      } else {
        // 12-bit 字典已满，发送 Clear Code 重置表结构
        emitCode(CLEAR_CODE);
        resetDictionary();
      }

      prefix = k;
    }
    emitCode(prefix);
    if (nextCode === 1 << codeSize && codeSize < 12) {
      codeSize++;
    }
  }

  emitCode(EOI_CODE);
  if (bitCount > 0) {
    writeByte(bitBuffer & 0xff);
  }
  flushSubBlock();
  out.push(0x00);

  return out;
}

function pushUint16LE(target: number[], value: number): void {
  const clamped = Math.max(0, Math.min(0xffff, Math.round(value)));
  target.push(clamped & 0xff, (clamped >> 8) & 0xff);
}

/**
 * 纯 TypeScript 零依赖 GIF89a + 可变位宽 LZW 多帧编码器。
 */
export function encodeGif89a(options: EncodeGifOptions): Uint8Array {
  const width = Math.round(options.width);
  const height = Math.round(options.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(
      getT()('runtime.offscreen.invalidGifSize', {
        width: String(options.width),
        height: String(options.height)
      })
    );
  }
  if (!Array.isArray(options.frames) || options.frames.length === 0) {
    throw new Error(getT()('runtime.offscreen.gifRequiresFrame'));
  }

  const pixelCount = width * height;
  const expectedRgbaLen = pixelCount * 4;
  const loopCount = Math.max(0, Math.round(options.loopCount ?? 0));

  const bytes: number[] = [];

  // GIF89a 文件头
  bytes.push(0x47, 0x49, 0x46, 0x38, 0x39, 0x61);

  // Logical Screen Descriptor (7 bytes)
  pushUint16LE(bytes, width);
  pushUint16LE(bytes, height);
  // GCT 启用(1) + 8bit 色彩深度(7) + 未排序(0) + GCT 大小 2^(7+1)=256 色(7) => 0xF7
  bytes.push(0xf7, 0x00, 0x00);

  // Global Color Table (768 bytes)
  for (let i = 0; i < DETERMINISTIC_PALETTE.tableBytes.length; i++) {
    bytes.push(DETERMINISTIC_PALETTE.tableBytes[i]);
  }

  // NETSCAPE2.0 循环扩展块
  bytes.push(
    0x21,
    0xff,
    0x0b,
    0x4e,
    0x45,
    0x54,
    0x53,
    0x43,
    0x41,
    0x50,
    0x45,
    0x32,
    0x2e,
    0x30,
    0x03,
    0x01
  );
  pushUint16LE(bytes, loopCount);
  bytes.push(0x00);

  const dictTable = new Int32Array(LZW_DICT_SLOTS);

  // 逐帧写入 Graphic Control Extension + Image Descriptor + LZW 数据
  for (let idx = 0; idx < options.frames.length; idx++) {
    const frame = options.frames[idx];
    if (!frame?.rgba || frame.rgba.length < expectedRgbaLen) {
      throw new Error(
        getT()('runtime.offscreen.gifBufferTooSmall', {
          index: idx + 1,
          expected: expectedRgbaLen,
          actual: frame?.rgba?.length ?? 0
        })
      );
    }

    const delayCs = Math.max(2, Math.min(65535, Math.round(frame.delayCs || 2)));

    // Graphic Control Extension
    bytes.push(0x21, 0xf9, 0x04, 0x04);
    pushUint16LE(bytes, delayCs);
    bytes.push(0x00, 0x00);

    // Image Descriptor
    bytes.push(0x2c);
    pushUint16LE(bytes, 0);
    pushUint16LE(bytes, 0);
    pushUint16LE(bytes, width);
    pushUint16LE(bytes, height);
    bytes.push(0x00);

    // Table-Based Image Data
    bytes.push(LZW_MIN_CODE_SIZE);
    const indices = mapRgbaToIndices(frame.rgba, pixelCount);
    const lzwBlocks = encodeLzwImageData(indices, dictTable);
    for (let b = 0; b < lzwBlocks.length; b++) {
      bytes.push(lzwBlocks[b]);
    }
  }

  // GIF 文件结束符
  bytes.push(0x3b);

  return new Uint8Array(bytes);
}
