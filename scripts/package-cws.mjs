import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync
} from 'node:fs';
import { dirname, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extDistDir = resolve(rootDir, 'packages/extension/dist');
const releaseDir = resolve(rootDir, 'release');

const REQUIRED_DIST_FILES = [
  'manifest.json',
  'sidepanel.html',
  'options.html',
  'pairing.html',
  'blocked.html',
  'offscreen.html',
  'gif_viewer.html',
  'service-worker.js',
  'content/visual-indicator.js',
  'content/accessibility-tree.js',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
  'theme-boot.js',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json'
];

const FORBIDDEN_PATTERNS = [
  { label: 'gemini.google.com', regex: /gemini\.google\.com/i },
  { label: 'MOCK_SCREENSHOT_SVG', regex: /MOCK_SCREENSHOT_SVG/ },
  { label: 'linear-gradient', regex: /linear-gradient/i },
  { label: 'banned-purple-#7c3aed', regex: /#7c3aed/i },
  { label: 'banned-purple-#8b5cf6', regex: /#8b5cf6/i },
  { label: 'banned-purple-#a855f7', regex: /#a855f7/i }
];

// 生成标准 IEEE 802.3 CRC32 查找表
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosTimestamp(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

function walkFiles(dir, baseDir = dir) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const files = [];
  for (const entry of entries) {
    const absPath = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(absPath, baseDir));
    } else if (entry.isFile()) {
      const rel = relative(baseDir, absPath).split('\\').join(posix.sep);
      files.push({ absPath, relPath: rel });
    }
  }
  return files;
}

function buildZipArchive(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const { dosTime, dosDate } = getDosTimestamp();

  for (const file of files) {
    const raw = readFileSync(file.absPath);
    const compressed = raw.length > 0 ? deflateRawSync(raw, { level: 9 }) : raw;
    const useStore = raw.length === 0 || compressed.length >= raw.length;
    const method = useStore ? 0 : 8;
    const payload = useStore ? raw : compressed;
    const checksum = crc32(raw);
    const nameBuf = Buffer.from(file.relPath, 'utf8');

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuffer, eocd]);
}

function runCleanBuild() {
  const buildResult = spawnSync('pnpm -r build', {
    cwd: rootDir,
    stdio: 'inherit',
    shell: true,
    env: {
      ...process.env,
      EXPERIMENTAL_WEB_BRIDGE: '0'
    }
  });
  if (buildResult.error) {
    throw buildResult.error;
  }
  if (buildResult.status !== 0) {
    throw new Error(`纯净版构建失败，退出码 ${buildResult.status ?? 1}`);
  }
}

// 解析 __MSG_key__ 占位，词条缺失时原样返回以便上层报错
function resolveLocalizedField(manifest, value, locale = manifest.default_locale) {
  if (typeof value !== 'string') return '';
  const match = /^__MSG_(\w+)__$/.exec(value);
  if (!match) return value;
  if (typeof locale !== 'string' || !locale) {
    throw new Error('manifest 使用 __MSG_ 占位但缺少 default_locale');
  }
  const messagesPath = resolve(extDistDir, '_locales', locale, 'messages.json');
  if (!existsSync(messagesPath)) {
    throw new Error(`缺少语言包: _locales/${locale}/messages.json`);
  }
  let messages;
  try {
    messages = JSON.parse(readFileSync(messagesPath, 'utf8'));
  } catch (err) {
    throw new Error(`语言包解析失败 _locales/${locale}: ${err instanceof Error ? err.message : err}`);
  }
  const entry = messages?.[match[1]];
  return typeof entry?.message === 'string' ? entry.message : value;
}

function validateAndAuditDist() {
  if (!existsSync(extDistDir)) {
    throw new Error(`未找到构建产物目录: ${extDistDir}`);
  }

  for (const rel of REQUIRED_DIST_FILES) {
    const target = resolve(extDistDir, rel);
    if (!existsSync(target)) {
      throw new Error(`缺少必需产物文件: ${rel}`);
    }
  }

  const manifest = JSON.parse(
    readFileSync(resolve(extDistDir, 'manifest.json'), 'utf8')
  );
  const resolvedName = resolveLocalizedField(manifest, manifest.name);
  if (resolvedName !== 'OpenSide for Gemini') {
    throw new Error(`manifest.name 不符合预期: ${String(resolvedName)}`);
  }
  for (const locale of ['en', 'zh_CN']) {
    if (resolveLocalizedField(manifest, manifest.description, locale).startsWith('__MSG_')) {
      throw new Error(`_locales/${locale} 缺少 manifest.description 对应词条`);
    }
  }
  if (!manifest.version || typeof manifest.version !== 'string') {
    throw new Error('manifest.version 缺失');
  }
  if (
    Array.isArray(manifest.permissions) &&
    manifest.permissions.includes('nativeMessaging')
  ) {
    throw new Error('manifest.permissions 不得包含 nativeMessaging（应位于 optional_permissions）');
  }
  if (
    !Array.isArray(manifest.optional_permissions) ||
    !manifest.optional_permissions.includes('nativeMessaging')
  ) {
    throw new Error('manifest.optional_permissions 缺少 nativeMessaging');
  }

  const distFiles = walkFiles(extDistDir);
  for (const file of distFiles) {
    if (file.relPath.endsWith('.map')) {
      throw new Error(`商店发布包不得包含 source map 文件: ${file.relPath}`);
    }

    if (
      file.relPath.endsWith('.js') ||
      file.relPath.endsWith('.html') ||
      file.relPath.endsWith('.css')
    ) {
      const content = readFileSync(file.absPath, 'utf8');

      if (file.relPath.startsWith('content/') && file.relPath.endsWith('.js')) {
        if (/^\s*(?:import|export)\s+/m.test(content)) {
          throw new Error(`Content Script 检测到顶层 ESM 语法: ${file.relPath}`);
        }
      }

      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.regex.test(content)) {
          throw new Error(`产物合规扫描命中禁用特征 (${rule.label}): ${file.relPath}`);
        }
      }
    }
  }

  return { manifest, distFiles };
}

function main() {
  console.log('[package:cws] 1/3 执行纯净版构建 (EXPERIMENTAL_WEB_BRIDGE=0)...');
  runCleanBuild();

  console.log('[package:cws] 2/3 执行产物完整性与合规静态审计...');
  const { manifest, distFiles } = validateAndAuditDist();

  console.log('[package:cws] 3/3 写入 Chrome Web Store 上传 ZIP 归档...');
  mkdirSync(releaseDir, { recursive: true });
  const zipFileName = `openside-for-gemini-v${manifest.version}-cws.zip`;
  const zipOutPath = resolve(releaseDir, zipFileName);
  const zipBytes = buildZipArchive(distFiles);
  writeFileSync(zipOutPath, zipBytes);

  console.log(
    `[package:cws] 打包成功: ${zipOutPath} (${distFiles.length} 个文件, ${zipBytes.length} 字节)`
  );
}

main();
