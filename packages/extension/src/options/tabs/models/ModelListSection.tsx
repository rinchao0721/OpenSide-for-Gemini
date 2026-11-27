import {
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Trash2
} from 'lucide-react';
import type { ModelDescriptor, ProviderConfig } from '@gemini-chrome/shared';
import { M3Switch } from '../../../components/M3Switch';
import { M3Tooltip } from '../../../components/M3Tooltip';
import type { TFunction } from '../../../i18n';
import { getCapabilityLabel } from './modelUtils';

interface ModelListSectionProps {
  t: TFunction;
  provider: ProviderConfig;
  visibleModels: ModelDescriptor[];
  enabledModelCount: number;
  modelSearch: string;
  onModelSearchChange: (val: string) => void;
  visionOnly: boolean;
  onToggleVisionOnly: () => void;
  fetching: boolean;
  fetchFeedback: { ok: boolean; text: string } | null;
  manualModelOpen: boolean;
  onToggleManualModelOpen: () => void;
  manualModelId: string;
  onManualModelIdChange: (val: string) => void;
  onAddManualModel: () => void;
  onFetchModels: (providerId: string) => void;
  onSetProviderModelsEnabled: (
    providerId: string,
    modelIds: string[],
    enabled: boolean
  ) => void;
  onToggleModelEnabled: (providerId: string, modelId: string) => void;
  onToggleModelThinking: (providerId: string, modelId: string) => void;
  onRemoveModel: (providerId: string, modelId: string) => void;
}

export function ModelListSection({
  t,
  provider,
  visibleModels,
  enabledModelCount,
  modelSearch,
  onModelSearchChange,
  visionOnly,
  onToggleVisionOnly,
  fetching,
  fetchFeedback,
  manualModelOpen,
  onToggleManualModelOpen,
  manualModelId,
  onManualModelIdChange,
  onAddManualModel,
  onFetchModels,
  onSetProviderModelsEnabled,
  onToggleModelEnabled,
  onToggleModelThinking,
  onRemoveModel
}: ModelListSectionProps) {
  return (
    <section
      className="flex flex-col gap-3 rounded-[16px] p-4"
      style={{ backgroundColor: 'var(--m3-surface-low)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('options.models.list.sectionTitle')}
          </span>
          <span
            className="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text-2)'
            }}
          >
            {t('options.models.list.countSummary', {
              enabled: enabledModelCount,
              total: provider.models.length
            })}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={fetching}
            onClick={() => onFetchModels(provider.id)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium disabled:opacity-60"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            <RefreshCw size={13} className={fetching ? 'animate-spin' : ''} />
            <span>
              {fetching
                ? t('options.models.list.fetching')
                : t('options.models.list.fetchModels')}
            </span>
          </button>
          <button
            type="button"
            onClick={onToggleManualModelOpen}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <Plus size={14} />
            <span>{t('options.models.list.manualAdd')}</span>
          </button>
        </div>
      </div>

      {/* 搜索、仅看支持读图与批量操作条 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[160px] flex-1">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--m3-text-3)]"
          />
          <input
            type="text"
            value={modelSearch}
            onChange={(e) => onModelSearchChange(e.target.value)}
            placeholder={t('options.models.placeholders.searchModels')}
            className="h-8 w-full rounded-full border border-transparent pl-8.5 pr-3 text-[12px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <button
          type="button"
          onClick={onToggleVisionOnly}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium transition-colors"
          style={{
            backgroundColor: visionOnly
              ? 'var(--m3-primary-container)'
              : 'var(--m3-bg)',
            color: visionOnly
              ? 'var(--m3-on-primary-container)'
              : 'var(--m3-text-2)'
          }}
        >
          <ImageIcon size={13} />
          <span>{t('options.models.list.visionOnly')}</span>
        </button>

        <button
          type="button"
          disabled={visibleModels.length === 0}
          onClick={() =>
            onSetProviderModelsEnabled(
              provider.id,
              visibleModels.map((m) => m.id),
              true
            )
          }
          className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-45"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-primary)'
          }}
        >
          {t('options.models.list.selectAllVisible')}
        </button>
        <button
          type="button"
          disabled={visibleModels.length === 0}
          onClick={() =>
            onSetProviderModelsEnabled(
              provider.id,
              visibleModels.map((m) => m.id),
              false
            )
          }
          className="h-8 cursor-pointer rounded-full border-0 px-3 text-[11.5px] font-medium disabled:opacity-45"
          style={{
            backgroundColor: 'var(--m3-bg)',
            color: 'var(--m3-text-2)'
          }}
        >
          {t('options.models.list.deselectAllVisible')}
        </button>
      </div>

      {fetchFeedback ? (
        <div
          className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
          style={{
            backgroundColor: fetchFeedback.ok
              ? 'var(--m3-ok-bg)'
              : 'var(--m3-err-bg)',
            color: fetchFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
          }}
        >
          {fetchFeedback.text}
        </div>
      ) : null}

      {manualModelOpen ? (
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={manualModelId}
            onChange={(e) => onManualModelIdChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onAddManualModel();
            }}
            placeholder={t('options.models.placeholders.manualModelId')}
            className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
          <button
            type="button"
            onClick={onAddManualModel}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('common.action.confirm')}
          </button>
        </div>
      ) : null}

      {visibleModels.length === 0 ? (
        <div
          className="rounded-[10px] px-3 py-5 text-center text-[12px] text-[var(--m3-text-3)]"
          style={{ backgroundColor: 'var(--m3-bg)' }}
        >
          {t('options.models.list.empty')}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {visibleModels.map((model) => {
            const hasVision = model.capabilities.includes('vision');
            const hasThinking = model.capabilities.includes('thinking');
            const staticCaps = model.capabilities.filter(
              (c) => c !== 'vision' && c !== 'thinking'
            );
            return (
              <div
                key={model.id}
                className="flex items-center justify-between gap-2.5 rounded-[10px] px-3 py-2"
                style={{ backgroundColor: 'var(--m3-bg)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <span className="truncate font-mono text-[12.5px] font-medium text-[var(--m3-text)]">
                      {model.id}
                    </span>
                    {model.label && model.label !== model.id ? (
                      <span className="truncate text-[11px] text-[var(--m3-text-3)]">
                        {model.label}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {staticCaps.map((cap) => (
                      <span
                        key={cap}
                        className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--m3-surface-high)',
                          color: 'var(--m3-text-2)'
                        }}
                      >
                        {getCapabilityLabel(t, cap)}
                      </span>
                    ))}
                    {/* 思考能力可手动开关，覆盖名称推断结果 */}
                    <M3Tooltip label={t('options.models.list.toggleThinkingTooltip')}>
                      <button
                        type="button"
                        aria-pressed={hasThinking}
                        onClick={() => onToggleModelThinking(provider.id, model.id)}
                        className="cursor-pointer rounded-full border-0 px-2 py-0.5 text-[11px] font-medium transition-colors"
                        style={{
                          backgroundColor: hasThinking
                            ? 'var(--m3-primary-container)'
                            : 'transparent',
                          color: hasThinking
                            ? 'var(--m3-on-primary-container)'
                            : 'var(--m3-text-3)',
                          boxShadow: hasThinking ? 'none' : 'inset 0 0 0 1px var(--m3-outline)'
                        }}
                      >
                        {getCapabilityLabel(t, 'thinking')}
                      </button>
                    </M3Tooltip>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {hasVision ? (
                    <M3Tooltip label={t('options.models.list.supportsVision')}>
                      <span
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--m3-primary)]"
                        aria-label={t('options.models.list.supportsVision')}
                      >
                        <ImageIcon size={16} />
                      </span>
                    </M3Tooltip>
                  ) : null}
                  <M3Switch
                    ariaLabel={t('options.models.list.toggleModelAria', {
                      id: model.id
                    })}
                    checked={model.enabled}
                    onCheckedChange={() =>
                      onToggleModelEnabled(provider.id, model.id)
                    }
                  />
                  <button
                    type="button"
                    onClick={() => onRemoveModel(provider.id, model.id)}
                    aria-label={t('options.models.list.removeModelAria', {
                      id: model.id
                    })}
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-3)] hover:bg-[var(--m3-err-bg)] hover:text-[var(--m3-err)]"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
