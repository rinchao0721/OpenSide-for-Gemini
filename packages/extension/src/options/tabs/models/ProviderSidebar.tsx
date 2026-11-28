import { Plus, RefreshCw, Search } from 'lucide-react';
import type { ProviderConfig } from '@gemini-chrome/shared';
import type { TFunction } from '../../../i18n';
import { getProviderShort } from './modelUtils';

interface ProviderSidebarProps {
  t: TFunction;
  searchQuery: string;
  onSearchQueryChange: (val: string) => void;
  builtinProviders: ProviderConfig[];
  addedProviders: ProviderConfig[];
  selectedProviderId: string | undefined;
  catalogViewOpen: boolean;
  onSelectProvider: (providerId: string) => void;
  onOpenCatalog: () => void;
  catalogUpdating: boolean;
  catalogUpdatedAt: string | null;
  catalogError: string | null;
  onRefreshModelCatalog: () => void;
}

export function ProviderSidebar({
  t,
  searchQuery,
  onSearchQueryChange,
  builtinProviders,
  addedProviders,
  selectedProviderId,
  catalogViewOpen,
  onSelectProvider,
  onOpenCatalog,
  catalogUpdating,
  catalogUpdatedAt,
  catalogError,
  onRefreshModelCatalog
}: ProviderSidebarProps) {
  const renderProviderCatalogItem = (prov: ProviderConfig) => {
    const isActive = !catalogViewOpen && selectedProviderId === prov.id;
    const enabledCount = prov.models.filter((m) => m.enabled).length;
    return (
      <button
        key={prov.id}
        type="button"
        onClick={() => onSelectProvider(prov.id)}
        className={`flex w-full cursor-pointer items-center gap-2.5 rounded-[12px] border-0 px-2.5 py-2 text-left transition-colors ${
          !isActive ? 'hover:bg-[var(--m3-surface)]' : ''
        }`}
        style={{
          backgroundColor: isActive
            ? 'var(--m3-primary-container)'
            : 'transparent',
          color: isActive ? 'var(--m3-on-primary-container)' : 'var(--m3-text)'
        }}
      >
        <span
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[11px] font-bold"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {getProviderShort(prov)}
        </span>
        <span className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold">{prov.name}</div>
          <div className="flex items-center gap-1.5 text-[11px] opacity-80">
            <span className="truncate">
              {t('options.models.sidebar.enabledCount', { n: enabledCount })}
            </span>
            {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
            __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
            prov.protocol === 'gemini-web-experimental' ? (
              <span
                className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none"
                style={{
                  backgroundColor: 'var(--m3-warn-bg)',
                  color: 'var(--m3-warn)'
                }}
              >
                {t('options.models.sidebar.experimentalBadge')}
              </span>
            ) : null}
          </div>
        </span>
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{
            backgroundColor: prov.enabled ? 'var(--m3-ok)' : 'var(--m3-text-3)'
          }}
        />
      </button>
    );
  };

  return (
    <aside
      className="flex w-full shrink-0 flex-col gap-2.5 p-3 md:w-[220px]"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div className="relative flex items-center">
        <Search
          size={14}
          className="pointer-events-none absolute left-3 text-[var(--m3-text-3)]"
        />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          placeholder={t('options.models.placeholders.searchProviders')}
          className="h-9 w-full rounded-full border-0 pl-8.5 pr-3 text-[12px] outline-none"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-text)'
          }}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
        {builtinProviders.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <div className="px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
              {t('options.models.sidebar.coreProviders')}
            </div>
            {builtinProviders.map(renderProviderCatalogItem)}
          </div>
        ) : null}

        {addedProviders.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <div className="px-2 py-1 text-[11px] font-semibold text-[var(--m3-text-3)]">
              {t('options.models.sidebar.addedProviders')}
            </div>
            {addedProviders.map(renderProviderCatalogItem)}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <button
          type="button"
          onClick={onOpenCatalog}
          className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[12.5px] font-medium transition-opacity hover:opacity-90"
          style={{
            backgroundColor: catalogViewOpen
              ? 'var(--m3-primary)'
              : 'var(--m3-primary-container)',
            color: catalogViewOpen
              ? 'var(--m3-on-primary)'
              : 'var(--m3-on-primary-container)'
          }}
        >
          <Plus size={15} />
          <span>{t('options.models.sidebar.addProvider')}</span>
        </button>

        <button
          type="button"
          disabled={catalogUpdating}
          onClick={onRefreshModelCatalog}
          className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[11.5px] font-medium disabled:opacity-60"
          style={{
            backgroundColor: 'var(--m3-surface-high)',
            color: 'var(--m3-text-2)'
          }}
        >
          <RefreshCw size={12} className={catalogUpdating ? 'animate-spin' : ''} />
          <span>
            {catalogUpdating
              ? t('options.models.catalogUpdate.updating')
              : t('options.models.catalogUpdate.button')}
          </span>
        </button>

        <div className="px-1 text-center text-[10.5px] leading-tight text-[var(--m3-text-3)]">
          {catalogError ? (
            <span className="text-[var(--m3-err)]">{catalogError}</span>
          ) : catalogUpdatedAt ? (
            <span>
              {t('options.models.catalogUpdate.lastUpdated', {
                time: new Date(catalogUpdatedAt).toLocaleString()
              })}
            </span>
          ) : (
            <span>{t('options.models.catalogUpdate.neverUpdated')}</span>
          )}
        </div>
      </div>
    </aside>
  );
}
