import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_HOST_NAME } from '@gemini-chrome/shared';

export type TargetBrowser = 'chrome' | 'edge' | 'chromium';

export interface NativeHostManifest {
  name: string;
  description: string;
  path: string;
  type: 'stdio';
  allowed_origins: string[];
}

export interface BuildManifestOptions {
  hostPath: string;
  extensionId: string;
  origin?: string;
}

export interface InstallTargetPaths {
  wrapperPath: string;
  manifestPath: string;
  manifestDir: string;
  registryKey?: string;
}

export interface GetTargetPathsOptions {
  browser?: TargetBrowser;
  platform?: NodeJS.Platform;
  homeDir?: string;
  localAppDataDir?: string;
  installDir?: string;
}

export interface InstallCliOptions {
  extensionId?: string;
  browser: TargetBrowser;
  uninstall: boolean;
  dryRun: boolean;
}

export interface InstallHostExecutionResult {
  action: 'install' | 'uninstall';
  dryRun: boolean;
  paths: InstallTargetPaths;
  wrapperContent?: string;
  manifest?: NativeHostManifest;
  registryCommand?: string[];
}

export function buildNativeManifest(
  options: BuildManifestOptions
): NativeHostManifest {
  const origin =
    options.origin ?? `chrome-extension://${options.extensionId.trim()}/`;
  return {
    name: BRIDGE_HOST_NAME,
    description: 'Gemini for Chrome Native Messaging & Local MCP Bridge Host',
    path: options.hostPath,
    type: 'stdio',
    allowed_origins: [origin]
  };
}

// 显式写入 node.exe 与 host.js 绝对路径，规避 Chrome 拉起宿主时缺少用户 PATH 的问题
export function buildWindowsWrapperScript(
  nodeExecPath: string,
  hostScriptPath: string
): string {
  return `@echo off\r\n"${nodeExecPath}" "${hostScriptPath}" %*\r\n`;
}

export function buildPosixWrapperScript(
  nodeExecPath: string,
  hostScriptPath: string
): string {
  const escapedNode = nodeExecPath.replace(/'/g, "'\\''");
  const escapedHost = hostScriptPath.replace(/'/g, "'\\''");
  return `#!/bin/sh\nexec '${escapedNode}' '${escapedHost}' "$@"\n`;
}

export function getTargetPaths(
  options: GetTargetPathsOptions = {}
): InstallTargetPaths {
  const browser = options.browser ?? 'chrome';
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? os.homedir();
  const localAppData =
    options.localAppDataDir ??
    process.env.LOCALAPPDATA ??
    path.join(homeDir, 'AppData', 'Local');

  if (platform === 'win32') {
    const baseDir =
      options.installDir ?? path.join(localAppData, 'GeminiForChrome', 'NativeHost');
    const registryRoot =
      browser === 'edge'
        ? 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts'
        : browser === 'chromium'
          ? 'HKCU\\Software\\Chromium\\NativeMessagingHosts'
          : 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts';
    return {
      wrapperPath: path.join(baseDir, 'gemini-chrome-host.cmd'),
      manifestPath: path.join(baseDir, `${BRIDGE_HOST_NAME}.json`),
      manifestDir: baseDir,
      registryKey: `${registryRoot}\\${BRIDGE_HOST_NAME}`
    };
  }

  let manifestDir: string;
  if (platform === 'darwin') {
    const appSupport = path.join(homeDir, 'Library', 'Application Support');
    const browserDir =
      browser === 'edge'
        ? path.join(appSupport, 'Microsoft Edge')
        : browser === 'chromium'
          ? path.join(appSupport, 'Chromium')
          : path.join(appSupport, 'Google', 'Chrome');
    manifestDir = path.join(browserDir, 'NativeMessagingHosts');
  } else {
    const configRoot = path.join(homeDir, '.config');
    const browserDir =
      browser === 'edge'
        ? path.join(configRoot, 'microsoft-edge')
        : browser === 'chromium'
          ? path.join(configRoot, 'chromium')
          : path.join(configRoot, 'google-chrome');
    manifestDir = path.join(browserDir, 'NativeMessagingHosts');
  }

  const wrapperDir =
    options.installDir ??
    path.join(homeDir, '.local', 'share', 'gemini-for-chrome', 'native-host');

  return {
    wrapperPath: path.join(wrapperDir, 'gemini-chrome-host.sh'),
    manifestPath: path.join(manifestDir, `${BRIDGE_HOST_NAME}.json`),
    manifestDir
  };
}

export function parseInstallCliArgs(argv: string[]): InstallCliOptions {
  let extensionId: string | undefined;
  let browser: TargetBrowser = 'chrome';
  let uninstall = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--extension-id' && next) {
      extensionId = next.trim();
      i += 1;
    } else if (arg === '--browser' && next) {
      const normalized = next.trim().toLowerCase();
      if (normalized === 'chrome' || normalized === 'edge' || normalized === 'chromium') {
        browser = normalized;
      } else {
        throw new Error(`不支持的浏览器类型: ${next}（可选 chrome | edge | chromium）`);
      }
      i += 1;
    } else if (arg === '--uninstall') {
      uninstall = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  if (!uninstall) {
    if (!extensionId) {
      throw new Error('安装 Native Messaging 宿主必须提供 --extension-id <id>');
    }
    if (!/^[a-z]{32}$/.test(extensionId)) {
      throw new Error(`无效的 Chrome 扩展 ID 格式: ${extensionId}（应为 32 位小写字母）`);
    }
  }

  return { extensionId, browser, uninstall, dryRun };
}

function defaultHostScriptPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, 'host.js');
}

export function runInstallHost(
  options: InstallCliOptions,
  overrides: GetTargetPathsOptions & {
    nodeExecPath?: string;
    hostScriptPath?: string;
  } = {}
): InstallHostExecutionResult {
  const platform = overrides.platform ?? process.platform;
  const paths = getTargetPaths({
    ...overrides,
    browser: options.browser,
    platform
  });

  if (options.uninstall) {
    const registryCommand =
      platform === 'win32' && paths.registryKey
        ? ['reg.exe', 'delete', paths.registryKey, '/f']
        : undefined;

    if (!options.dryRun) {
      if (fs.existsSync(paths.manifestPath)) {
        fs.rmSync(paths.manifestPath, { force: true });
      }
      if (fs.existsSync(paths.wrapperPath)) {
        fs.rmSync(paths.wrapperPath, { force: true });
      }
      if (registryCommand && paths.registryKey) {
        try {
          execFileSync(registryCommand[0], registryCommand.slice(1), {
            stdio: 'ignore',
            windowsHide: true
          });
        } catch {
          // 注册表键本不存在时忽略卸载错误
        }
      }
    }

    return {
      action: 'uninstall',
      dryRun: options.dryRun,
      paths,
      registryCommand
    };
  }

  const nodeExecPath = overrides.nodeExecPath ?? process.execPath;
  const hostScriptPath = overrides.hostScriptPath ?? defaultHostScriptPath();
  const wrapperContent =
    platform === 'win32'
      ? buildWindowsWrapperScript(nodeExecPath, hostScriptPath)
      : buildPosixWrapperScript(nodeExecPath, hostScriptPath);

  const manifest = buildNativeManifest({
    hostPath: paths.wrapperPath,
    extensionId: options.extensionId!
  });

  const registryCommand =
    platform === 'win32' && paths.registryKey
      ? [
          'reg.exe',
          'add',
          paths.registryKey,
          '/ve',
          '/t',
          'REG_SZ',
          '/d',
          paths.manifestPath,
          '/f'
        ]
      : undefined;

  if (!options.dryRun) {
    fs.mkdirSync(path.dirname(paths.wrapperPath), { recursive: true });
    fs.mkdirSync(paths.manifestDir, { recursive: true });

    fs.writeFileSync(paths.wrapperPath, wrapperContent, 'utf8');
    if (platform !== 'win32') {
      fs.chmodSync(paths.wrapperPath, 0o755);
    }
    fs.writeFileSync(
      paths.manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8'
    );

    if (registryCommand) {
      execFileSync(registryCommand[0], registryCommand.slice(1), {
        stdio: 'pipe',
        windowsHide: true
      });
    }
  }

  return {
    action: 'install',
    dryRun: options.dryRun,
    paths,
    wrapperContent,
    manifest,
    registryCommand
  };
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  try {
    const cliOptions = parseInstallCliArgs(process.argv.slice(2));
    const result = runInstallHost(cliOptions);
    if (cliOptions.dryRun) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.action === 'install') {
      console.log(`已安装 Native Messaging 宿主: ${result.paths.manifestPath}`);
    } else {
      console.log(`已卸载 Native Messaging 宿主: ${result.paths.manifestPath}`);
    }
  } catch (err) {
    console.error(
      '[install-host] 执行失败:',
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  }
}
