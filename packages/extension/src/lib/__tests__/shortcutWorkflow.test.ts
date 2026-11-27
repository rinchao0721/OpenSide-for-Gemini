import { describe, expect, it } from 'vitest';
import type { ShortcutItem } from '@gemini-chrome/shared';
import { getT } from '../../i18n';
import {
  buildHybridShortcutPrompt,
  checkShortcutDomainMatch,
  filterShortcutsByQuery,
  findMatchedShortcutByInput,
  formatScheduledTaskCronLabel,
  normalizeSlashCommand
} from '../shortcutWorkflow';

const SAMPLE_SHORTCUTS: ShortcutItem[] = [
  {
    id: 'sc-1',
    command: '/summarize',
    title: '摘要当前页面',
    prompt: '总结网页正文要点',
    enabled: true,
    runCount: 3
  },
  {
    id: 'sc-2',
    command: '/extract',
    title: '提取仓库列表',
    prompt: '导出当前列表为表格',
    boundDomain: '*.github.com',
    enabled: true,
    runCount: 1,
    recordedSteps: [
      {
        type: 'click',
        timestamp: 1000,
        selector: '#search-input',
        label: '搜索框'
      },
      {
        type: 'input',
        timestamp: 1500,
        selector: '#search-input',
        label: '搜索框',
        value: 'gemini'
      },
      {
        type: 'input',
        timestamp: 1800,
        selector: '#token-input',
        label: '访问令牌',
        value: '***[已脱敏]',
        redacted: true
      },
      {
        type: 'keypress',
        timestamp: 2000,
        selector: '#search-input',
        key: 'Enter'
      }
    ]
  },
  {
    id: 'sc-disabled',
    command: '/legacy',
    title: '已停用指令',
    prompt: '不应被过滤出现',
    enabled: false,
    runCount: 0
  }
];

describe('shortcutWorkflow 纯函数测试', () => {
  it('normalizeSlashCommand 应清理空白并强制补全前导斜杠', () => {
    expect(normalizeSlashCommand('deploy')).toBe('/deploy');
    expect(normalizeSlashCommand('  /sync   prod  ')).toBe('/syncprod');
    expect(normalizeSlashCommand('   ')).toBe('');
  });

  it('filterShortcutsByQuery 应仅保留启用项并按命令/标题/提示词匹配', () => {
    expect(filterShortcutsByQuery(SAMPLE_SHORTCUTS, '/')).toHaveLength(2);
    expect(filterShortcutsByQuery(SAMPLE_SHORTCUTS, '/ext')).toHaveLength(1);
    expect(filterShortcutsByQuery(SAMPLE_SHORTCUTS, '/表格')[0]?.id).toBe('sc-2');
    expect(filterShortcutsByQuery(SAMPLE_SHORTCUTS, '/legacy')).toHaveLength(0);
  });

  it('findMatchedShortcutByInput 应精准解析命令与附加参数', () => {
    const matched = findMatchedShortcutByInput(
      SAMPLE_SHORTCUTS,
      '  /extract   仅筛选 TypeScript 仓库 '
    );
    expect(matched?.shortcut.id).toBe('sc-2');
    expect(matched?.extraArgs).toBe('仅筛选 TypeScript 仓库');
    expect(findMatchedShortcutByInput(SAMPLE_SHORTCUTS, '/legacy')).toBeNull();
    expect(findMatchedShortcutByInput(SAMPLE_SHORTCUTS, '普通聊天文本')).toBeNull();
  });

  it('checkShortcutDomainMatch 应支持无绑定放行、通配剥离及子域名匹配', () => {
    expect(checkShortcutDomainMatch(SAMPLE_SHORTCUTS[0], 'example.com')).toEqual({
      ok: true
    });
    expect(checkShortcutDomainMatch(SAMPLE_SHORTCUTS[1], 'github.com')).toEqual({
      ok: true
    });
    expect(checkShortcutDomainMatch(SAMPLE_SHORTCUTS[1], 'gist.github.com')).toEqual({
      ok: true
    });
    const denied = checkShortcutDomainMatch(SAMPLE_SHORTCUTS[1], 'gitlab.com');
    expect(denied.ok).toBe(false);
    expect(denied.reason).toContain('github.com');
  });

  it('buildHybridShortcutPrompt 在存在录制步骤时应组装 C3 混合双轨提示词并保留脱敏占位', () => {
    const plain = buildHybridShortcutPrompt(SAMPLE_SHORTCUTS[0], '限定 3 条');
    expect(plain).toContain('总结网页正文要点');
    expect(plain).toContain('限定 3 条');
    expect(plain).not.toContain('browser_batch');

    const hybrid = buildHybridShortcutPrompt(SAMPLE_SHORTCUTS[1], '输出前 10 项');
    expect(hybrid).toContain('browser_batch');
    expect(hybrid).toContain('共 4 步');
    expect(hybrid).toContain('***[已脱敏]');
    expect(hybrid).toContain('导出当前列表为表格');
    expect(hybrid).toContain('输出前 10 项');
  });

  it('formatScheduledTaskCronLabel 应输出自然调度标签且不泄露内部代号', () => {
    const t = getT();
    expect(
      formatScheduledTaskCronLabel({
        scheduleType: 'interval',
        intervalMinutes: 30
      })
    ).toBe(t('runtime.shortcut.everyMinutes', { minutes: 30 }));
    expect(
      formatScheduledTaskCronLabel({
        scheduleType: 'interval',
        intervalMinutes: 120
      })
    ).toBe(t('runtime.shortcut.everyHours', { hours: 2 }));
    expect(
      formatScheduledTaskCronLabel({
        scheduleType: 'daily',
        timeOfDay: '08:30'
      })
    ).toBe(t('runtime.shortcut.dailyAt', { time: '08:30' }));
    expect(
      formatScheduledTaskCronLabel({
        scheduleType: 'weekly',
        timeOfDay: '10:00',
        weekdays: [1, 3, 5]
      })
    ).toBe(
      t('runtime.shortcut.weeklyAt', {
        days: [
          t('runtime.shortcut.weekdays.mon'),
          t('runtime.shortcut.weekdays.wed'),
          t('runtime.shortcut.weekdays.fri')
        ].join(t('runtime.shortcut.weekdayJoiner')),
        time: '10:00'
      })
    );
  });
});
