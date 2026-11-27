import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Tabs from '@radix-ui/react-tabs';
import { Check, ChevronDown, Cpu, Languages, Moon, Plug, Route, Shield, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { GeminiLogo } from '../components/GeminiLogo';
import { M3Tooltip, M3TooltipProvider } from '../components/M3Tooltip';
import { useDocumentLocale, useT, type TranslationKey } from '../i18n';
import {
  useSettingsStore,
  type ThemeMode,
  type UiLanguagePreference
} from '../stores/settingsStore';
import { McpTab } from './tabs/McpTab';
import { ModelsTab } from './tabs/ModelsTab';
import { RoutingTab } from './tabs/RoutingTab';
import { SecurityTab } from './tabs/SecurityTab';

type OptionTabId = 'models' | 'routing' | 'mcp' | 'security';

const LANGUAGE_OPTIONS: UiLanguagePreference[] = ['system', 'zh', 'en'];
const THEME_OPTIONS: Array<{ value: ThemeMode; labelKey: TranslationKey }> = [
  { value: 'system', labelKey: 'common.theme.system' },
  { value: 'light', labelKey: 'common.theme.lightShort' },
  { value: 'dark', labelKey: 'common.theme.darkShort' }
];

export function OptionsApp() {
  useDocumentLocale('common.pageTitle.options');
  const { t } = useT();

  const [activeTab, setActiveTab] = useState<OptionTabId>(() => {
    const tabParam = new URLSearchParams(window.location.search).get('tab');
    if (
      tabParam === 'models' ||
      tabParam === 'routing' ||
      tabParam === 'mcp' ||
      tabParam === 'security'
    ) {
      return tabParam;
    }
    return 'models';
  });
  const [toast, setToast] = useState<string | null>(null);
  const [isCompact, setIsCompact] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 720 : false
  );

  const themeMode = useSettingsStore((s) => s.themeMode);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const uiLanguage = useSettingsStore((s) => s.uiLanguage);
  const setUiLanguage = useSettingsStore((s) => s.setUiLanguage);
  const hydrate = useSettingsStore((s) => s.hydrate);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 719px)');
    setIsCompact(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  const navItems: Array<{ id: OptionTabId; label: string; icon: typeof Cpu }> = [
    { id: 'models', label: t('options.nav.models'), icon: Cpu },
    { id: 'routing', label: t('options.nav.routing'), icon: Route },
    { id: 'mcp', label: t('options.nav.mcp'), icon: Plug },
    { id: 'security', label: t('options.nav.security'), icon: Shield }
  ];

  const themeLabel = t(
    THEME_OPTIONS.find((opt) => opt.value === themeMode)?.labelKey ?? 'common.theme.system'
  );
  const currentLangLabel = t(`common.language.${uiLanguage}`);

  return (
    <M3TooltipProvider>
      <div
        className="flex h-full w-full overflow-hidden"
        style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text)' }}
      >
        <Tabs.Root
          orientation="vertical"
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as OptionTabId)}
          className="flex min-h-0 min-w-0 flex-1 flex-row"
        >
          {/* 左侧导航栏：宽屏 200px，小于 720px 收成 64px 图标栏 */}
          <nav
            className={`flex shrink-0 flex-col py-3.5 transition-[width] duration-150 ${
              isCompact ? 'w-16 items-center px-2' : 'w-[200px] px-3'
            }`}
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <div
              className={`flex items-center pb-4 ${
                isCompact ? 'justify-center px-0' : 'gap-2.5 px-2.5'
              }`}
            >
              <GeminiLogo size={20} className="shrink-0" />
              {!isCompact ? (
                <span className="truncate text-[14.5px] font-semibold text-[var(--m3-text)]">
                  {t('options.title')}
                </span>
              ) : null}
            </div>

            <Tabs.List
              aria-label={t('options.nav.ariaLabel')}
              className="flex flex-col gap-1"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const isSelected = activeTab === item.id;
                const trigger = (
                  <Tabs.Trigger
                    key={item.id}
                    value={item.id}
                    aria-label={item.label}
                    className={`flex h-9 cursor-pointer items-center rounded-full border-0 text-[12.5px] outline-none transition-colors ${
                      isCompact
                        ? 'w-10 justify-center px-0'
                        : 'w-full gap-2.5 px-3 text-left'
                    } ${!isSelected ? 'hover:bg-[var(--m3-surface)]' : ''}`}
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--m3-primary-container)'
                        : 'transparent',
                      color: isSelected
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text-2)',
                      fontWeight: isSelected ? 600 : 500
                    }}
                  >
                    <Icon size={17} className="shrink-0" />
                    {!isCompact ? <span className="truncate">{item.label}</span> : null}
                  </Tabs.Trigger>
                );

                return isCompact ? (
                  <M3Tooltip key={item.id} label={item.label}>
                    {trigger}
                  </M3Tooltip>
                ) : (
                  trigger
                );
              })}
            </Tabs.List>

            <div className="mt-auto flex flex-col gap-1.5 pt-3">
              <DropdownMenu.Root>
                {isCompact ? (
                  <M3Tooltip label={t('common.language.label')}>
                    <DropdownMenu.Trigger asChild>
                      <button
                        type="button"
                        aria-label={t('common.language.label')}
                        className="inline-flex h-9 w-10 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-high)]"
                        style={{
                          backgroundColor: 'var(--m3-surface)',
                          color: 'var(--m3-text)'
                        }}
                      >
                        <Languages size={16} />
                      </button>
                    </DropdownMenu.Trigger>
                  </M3Tooltip>
                ) : (
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      aria-label={t('common.language.label')}
                      className="inline-flex h-9 w-full cursor-pointer items-center gap-2 rounded-full border-0 px-3 text-[12px] font-medium transition-colors hover:bg-[var(--m3-surface-high)]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      <Languages size={15} className="shrink-0 text-[var(--m3-text-2)]" />
                      <span className="min-w-0 flex-1 truncate text-left">{currentLangLabel}</span>
                      <ChevronDown size={14} className="shrink-0 text-[var(--m3-text-3)]" />
                    </button>
                  </DropdownMenu.Trigger>
                )}

                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    side={isCompact ? 'right' : 'top'}
                    align="start"
                    sideOffset={6}
                    className="z-[100] min-w-[164px] rounded-[14px] p-1.5"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)',
                      boxShadow: 'var(--m3-shadow-pop)'
                    }}
                  >
                    {LANGUAGE_OPTIONS.map((opt) => {
                      const active = uiLanguage === opt;
                      return (
                        <DropdownMenu.Item
                          key={opt}
                          onSelect={() => setUiLanguage(opt)}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                          style={{
                            color: active ? 'var(--m3-primary)' : 'var(--m3-text)',
                            fontWeight: active ? 600 : 400
                          }}
                        >
                          <span>{t(`common.language.${opt}`)}</span>
                          {active ? <Check size={14} /> : null}
                        </DropdownMenu.Item>
                      );
                    })}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>

              <DropdownMenu.Root>
                {isCompact ? (
                  <M3Tooltip label={t('common.theme.label')}>
                    <DropdownMenu.Trigger asChild>
                      <button
                        type="button"
                        aria-label={t('common.theme.label')}
                        className="inline-flex h-9 w-10 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-high)]"
                        style={{
                          backgroundColor: 'var(--m3-surface)',
                          color: 'var(--m3-text)'
                        }}
                      >
                        {themeMode === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
                      </button>
                    </DropdownMenu.Trigger>
                  </M3Tooltip>
                ) : (
                  <DropdownMenu.Trigger asChild>
                    <button
                      type="button"
                      aria-label={t('common.theme.label')}
                      className="inline-flex h-9 w-full cursor-pointer items-center gap-2 rounded-full border-0 px-3 text-[12px] font-medium transition-colors hover:bg-[var(--m3-surface-high)]"
                      style={{
                        backgroundColor: 'var(--m3-surface)',
                        color: 'var(--m3-text)'
                      }}
                    >
                      {themeMode === 'dark' ? (
                        <Moon size={15} className="shrink-0 text-[var(--m3-text-2)]" />
                      ) : (
                        <Sun size={15} className="shrink-0 text-[var(--m3-text-2)]" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-left">{themeLabel}</span>
                      <ChevronDown size={14} className="shrink-0 text-[var(--m3-text-3)]" />
                    </button>
                  </DropdownMenu.Trigger>
                )}

                <DropdownMenu.Portal>
                  <DropdownMenu.Content
                    side={isCompact ? 'right' : 'top'}
                    align="start"
                    sideOffset={6}
                    className="z-[100] min-w-[164px] rounded-[14px] p-1.5"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      color: 'var(--m3-text)',
                      boxShadow: 'var(--m3-shadow-pop)'
                    }}
                  >
                    {THEME_OPTIONS.map((opt) => {
                      const active = themeMode === opt.value;
                      return (
                        <DropdownMenu.Item
                          key={opt.value}
                          onSelect={() => setThemeMode(opt.value)}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-[12px] outline-none data-[highlighted]:bg-[var(--m3-surface)]"
                          style={{
                            color: active ? 'var(--m3-primary)' : 'var(--m3-text)',
                            fontWeight: active ? 600 : 400
                          }}
                        >
                          <span>{t(opt.labelKey)}</span>
                          {active ? <Check size={14} /> : null}
                        </DropdownMenu.Item>
                      );
                    })}
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </div>
          </nav>

          {/* 右侧独立滚动内容区 */}
          <main
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-l-[16px]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              boxShadow: '-1px 0 0 var(--m3-outline)'
            }}
          >
            <Tabs.Content
              value="models"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none data-[state=inactive]:hidden"
            >
              <ModelsTab onNotify={notify} />
            </Tabs.Content>

            <Tabs.Content
              value="routing"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none data-[state=inactive]:hidden"
            >
              <RoutingTab onNotify={notify} />
            </Tabs.Content>

            <Tabs.Content
              value="mcp"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none data-[state=inactive]:hidden"
            >
              <McpTab onNotify={notify} />
            </Tabs.Content>

            <Tabs.Content
              value="security"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden outline-none data-[state=inactive]:hidden"
            >
              <SecurityTab onNotify={notify} />
            </Tabs.Content>
          </main>
        </Tabs.Root>

        {toast ? (
          <div
            className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-2 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-text)',
              color: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-pop)'
            }}
          >
            {toast}
          </div>
        ) : null}
      </div>
    </M3TooltipProvider>
  );
}
