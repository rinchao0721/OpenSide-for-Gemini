import { ArrowLeft, Search, Sliders } from 'lucide-react';
import type { ProviderPreset } from '@gemini-chrome/shared';
import type { TFunction } from '../../../i18n';
import { PRESET_GROUPS, getProtocolLabel } from './modelUtils';

interface PresetCatalogViewProps {
  t: TFunction;
  presetSearch: string;
  onPresetSearchChange: (val: string) => void;
  filteredPresets: ProviderPreset[];
  onBack: () => void;
  onOpenCustomDialog: () => void;
  onSelectPreset: (preset: ProviderPreset) => void;
}

export function PresetCatalogView({
  t,
  presetSearch,
  onPresetSearchChange,
  filteredPresets,
  onBack,
  onOpenCustomDialog,
  onSelectPreset
}: PresetCatalogViewProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          >
            <ArrowLeft size={15} />
            <span>{t('options.models.catalog.backToConfig')}</span>
          </button>
          <span className="text-[15px] font-semibold text-[var(--m3-text)]">
            {t('options.models.catalog.title')}
          </span>
        </div>

        <div className="relative w-full sm:w-[250px]">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
          />
          <input
            type="text"
            value={presetSearch}
            onChange={(e) => onPresetSearchChange(e.target.value)}
            placeholder={t('options.models.placeholders.searchPresets')}
            className="h-9 w-full rounded-full border-0 pl-8.5 pr-3 text-[12px] outline-none"
            style={{
              backgroundColor: 'var(--m3-surface-low)',
              color: 'var(--m3-text)'
            }}
          />
        </div>
      </div>

      {/* 首屏自定义供应商入口卡 */}
      <button
        type="button"
        onClick={onOpenCustomDialog}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[16px] border-0 p-4 text-left transition-opacity hover:opacity-95"
        style={{
          backgroundColor: 'var(--m3-primary-container)',
          color: 'var(--m3-on-primary-container)'
        }}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-primary)'
            }}
          >
            <Sliders size={18} />
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold">
              {t('options.models.catalog.createCustomTitle')}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] opacity-85">
              {t('options.models.catalog.createCustomDesc')}
            </div>
          </div>
        </div>
        <span
          className="inline-flex h-9 shrink-0 items-center rounded-full px-4 text-[12.5px] font-medium"
          style={{
            backgroundColor: 'var(--m3-primary)',
            color: 'var(--m3-on-primary)'
          }}
        >
          {t('options.models.catalog.createNow')}
        </span>
      </button>

      {/* 按地域与部署类型分组的官方预设网格 */}
      {PRESET_GROUPS.map((group) => {
        const items = filteredPresets.filter((p) => p.group === group.key);
        if (items.length === 0) return null;
        return (
          <div key={group.key} className="flex flex-col gap-2">
            <div className="text-[12px] font-semibold text-[var(--m3-text-2)]">
              {t(group.titleKey)}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {items.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset)}
                  className="flex cursor-pointer flex-col gap-1.5 rounded-[16px] border-0 p-3.5 text-left transition-colors hover:bg-[var(--m3-surface)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-low)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold">
                      {preset.name}
                    </span>
                    <span
                      className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--m3-surface-high)',
                        color: 'var(--m3-text-2)'
                      }}
                    >
                      {preset.badge || getProtocolLabel(t, preset.protocol)}
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-[var(--m3-text-3)]">
                    {preset.baseUrl}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--m3-text-2)]">
                    <span>
                      {t('options.models.catalog.presetModelsCount', {
                        n: preset.defaultModels.length
                      })}
                    </span>
                    <span className="font-medium text-[var(--m3-primary)]">
                      {t('options.models.catalog.addPreset')}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
