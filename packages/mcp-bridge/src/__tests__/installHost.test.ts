import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BRIDGE_HOST_NAME } from '@gemini-chrome/shared';
import {
  buildNativeManifest,
  buildPosixWrapperScript,
  buildWindowsWrapperScript,
  getTargetPaths,
  parseInstallCliArgs,
  runInstallHost
} from '../install-host';

const SAMPLE_EXT_ID = 'abcdefghijklmnopqrstuvwxyzabcdef';

describe('install-host 跨平台安装逻辑与纯函数验证', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('生成符合 Chrome Native Messaging 规范的 manifest 与各平台包装脚本', () => {
    const manifest = buildNativeManifest({
      hostPath: 'C:\\Local\\gemini-chrome-host.cmd',
      extensionId: SAMPLE_EXT_ID
    });

    expect(manifest).toEqual({
      name: BRIDGE_HOST_NAME,
      description: 'Gemini for Chrome Native Messaging & Local MCP Bridge Host',
      path: 'C:\\Local\\gemini-chrome-host.cmd',
      type: 'stdio',
      allowed_origins: [`chrome-extension://${SAMPLE_EXT_ID}/`]
    });

    const winCmd = buildWindowsWrapperScript(
      'C:\\Program Files\\nodejs\\node.exe',
      'F:\\dev\\host.js'
    );
    expect(winCmd).toContain('@echo off');
    expect(winCmd).toContain('"C:\\Program Files\\nodejs\\node.exe" "F:\\dev\\host.js" %*');

    const posixSh = buildPosixWrapperScript('/usr/local/bin/node', '/opt/bridge/host.js');
    expect(posixSh).toContain('#!/bin/sh');
    expect(posixSh).toContain("exec '/usr/local/bin/node' '/opt/bridge/host.js' \"$@\"");
  });

  it('正确计算 Windows / macOS / Linux 各浏览器目标路径与注册表键', () => {
    const winEdge = getTargetPaths({
      platform: 'win32',
      browser: 'edge',
      homeDir: 'C:\\Users\\demo',
      localAppDataDir: 'C:\\Users\\demo\\AppData\\Local'
    });
    expect(winEdge.registryKey).toBe(
      `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${BRIDGE_HOST_NAME}`
    );
    expect(winEdge.wrapperPath.endsWith('gemini-chrome-host.cmd')).toBe(true);

    const macChrome = getTargetPaths({
      platform: 'darwin',
      browser: 'chrome',
      homeDir: '/Users/demo'
    });
    expect(macChrome.manifestPath).toBe(
      path.join(
        '/Users/demo',
        'Library',
        'Application Support',
        'Google',
        'Chrome',
        'NativeMessagingHosts',
        `${BRIDGE_HOST_NAME}.json`
      )
    );

    const linuxChromium = getTargetPaths({
      platform: 'linux',
      browser: 'chromium',
      homeDir: '/home/demo'
    });
    expect(linuxChromium.manifestPath).toBe(
      path.join(
        '/home/demo',
        '.config',
        'chromium',
        'NativeMessagingHosts',
        `${BRIDGE_HOST_NAME}.json`
      )
    );
  });

  it('支持 --dry-run 不写盘并在临时目录完成安装与卸载校验（不修改真实系统注册表）', () => {
    const cliOptions = parseInstallCliArgs([
      '--extension-id',
      SAMPLE_EXT_ID,
      '--browser',
      'chrome',
      '--dry-run'
    ]);
    const dryTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'gfc-dry-'));
    tempDirs.push(dryTemp);

    const dryResult = runInstallHost(cliOptions, {
      platform: 'win32',
      localAppDataDir: dryTemp,
      installDir: path.join(dryTemp, 'host'),
      nodeExecPath: 'C:\\node\\node.exe',
      hostScriptPath: 'C:\\bridge\\dist\\host.js'
    });

    expect(dryResult.dryRun).toBe(true);
    expect(dryResult.registryCommand?.[0]).toBe('reg.exe');
    expect(fs.existsSync(dryResult.paths.manifestPath)).toBe(false);
    expect(fs.existsSync(dryResult.paths.wrapperPath)).toBe(false);

    // 使用 POSIX 沙箱目录实测写盘与卸载清理，不触碰 Windows 注册表
    const sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), 'gfc-posix-'));
    tempDirs.push(sandboxHome);

    const installResult = runInstallHost(
      {
        extensionId: SAMPLE_EXT_ID,
        browser: 'chrome',
        uninstall: false,
        dryRun: false
      },
      {
        platform: 'linux',
        homeDir: sandboxHome,
        nodeExecPath: '/usr/bin/node',
        hostScriptPath: '/opt/gemini-chrome/dist/host.js'
      }
    );

    expect(fs.existsSync(installResult.paths.wrapperPath)).toBe(true);
    expect(fs.existsSync(installResult.paths.manifestPath)).toBe(true);

    const savedManifest = JSON.parse(
      fs.readFileSync(installResult.paths.manifestPath, 'utf8')
    ) as { path: string; allowed_origins: string[] };
    expect(savedManifest.path).toBe(installResult.paths.wrapperPath);
    expect(savedManifest.allowed_origins).toEqual([
      `chrome-extension://${SAMPLE_EXT_ID}/`
    ]);

    runInstallHost(
      {
        browser: 'chrome',
        uninstall: true,
        dryRun: false
      },
      {
        platform: 'linux',
        homeDir: sandboxHome
      }
    );

    expect(fs.existsSync(installResult.paths.wrapperPath)).toBe(false);
    expect(fs.existsSync(installResult.paths.manifestPath)).toBe(false);
  });

  it('对缺失或非法 --extension-id 抛出明确参数校验错误', () => {
    expect(() => parseInstallCliArgs([])).toThrow(/--extension-id/);
    expect(() =>
      parseInstallCliArgs(['--extension-id', 'invalid-id'])
    ).toThrow(/无效的 Chrome 扩展 ID/);
  });
});
