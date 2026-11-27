import * as Tabs from '@radix-ui/react-tabs';
import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { GeminiLogo } from '../components/GeminiLogo';
import { useSettingsStore } from '../stores/settingsStore';
import { McpTab } from './tabs/McpTab';
import { ModelsTab } from './tabs/ModelsTab';
import { RoutingTab } from './tabs/RoutingTab';
import { SecurityTab } from './tabs/SecurityTab';

type OptionTabId = 'models' | 'routing' | 'mcp' | 'security';

const TAB_ITEMS: Array<{ id: OptionTabId; label: string }> = [
  { id: 'models', label: '模型服务' },
  { id: 'routing', label: 'Profile 与角色路由' },
  { id: 'mcp', label: 'MCP 桥接' },
  { id: 'security', label: '安全与快捷指令' }
];

export function OptionsApp() {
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

  const themeMode = useSettingsStore((s) => s.themeMode);
  const toggleThemeMode = useSettingsStore((s) => s.toggleThemeMode);
  const hydrate = useSettingsStore((s) => s.hydrate);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text)' }}
    >
      <Tabs.Root
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as OptionTabId)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header
          className="flex h-12 shrink-0 items-center justify-between gap-3 px-4"
          style={{
            backgroundColor: 'var(--m3-bg)',
            borderBottom: '1px solid var(--m3-outline)'
          }}
        >
          <div className="flex shrink-0 items-center gap-2">
            <GeminiLogo size={16} />
            <span className="text-[13.5px] font-semibold text-[var(--m3-text)]">
              配置中心
            </span>
          </div>

          <Tabs.List
            aria-label="配置中心分组"
            className="flex h-full min-w-0 items-center gap-1 overflow-x-auto"
          >
            {TAB_ITEMS.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <Tabs.Trigger
                  key={tab.id}
                  value={tab.id}
                  className="relative flex h-full cursor-pointer items-center whitespace-nowrap border-0 bg-transparent px-3 text-[12px] outline-none transition-colors"
                  style={{
                    color: isSelected
                      ? 'var(--m3-primary)'
                      : 'var(--m3-text-2)',
                    fontWeight: isSelected ? 600 : 500
                  }}
                >
                  {tab.label}
                  {isSelected ? (
                    <span
                      className="absolute inset-x-2.5 bottom-0 h-[2.5px] rounded-t"
                      style={{ backgroundColor: 'var(--m3-primary)' }}
                    />
                  ) : null}
                </Tabs.Trigger>
              );
            })}
          </Tabs.List>

          <button
            type="button"
            onClick={toggleThemeMode}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          >
            {themeMode === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            <span>{themeMode === 'light' ? '深色' : '浅色'}</span>
          </button>
        </header>

        <Tabs.Content
          value="models"
          className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
        >
          <ModelsTab onNotify={notify} />
        </Tabs.Content>

        <Tabs.Content
          value="routing"
          className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
        >
          <RoutingTab onNotify={notify} />
        </Tabs.Content>

        <Tabs.Content
          value="mcp"
          className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
        >
          <McpTab onNotify={notify} />
        </Tabs.Content>

        <Tabs.Content
          value="security"
          className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
        >
          <SecurityTab onNotify={notify} />
        </Tabs.Content>
      </Tabs.Root>

      {toast ? (
        <div
          className="pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full px-4 py-1.5 text-[11.5px] font-medium"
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
  );
}
