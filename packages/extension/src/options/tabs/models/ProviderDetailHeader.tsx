import { Trash2 } from 'lucide-react';
import type { ProviderConfig } from '@gemini-chrome/shared';
import { M3Select } from '../../../components/M3Select';
import { M3Switch } from '../../../components/M3Switch';
import type { TFunction } from '../../../i18n';
import type { CustomProviderProtocol } from '../../../stores/settingsStore';
import {
  CUSTOM_PROTOCOL_DEFAULTS,
  PROTOCOL_DEFAULT_BASE_SET,
  getHeaderSubtitle,
  getProtocolLabel,
  getProviderShort
} from './modelUtils';

interface ProviderDetailHeaderProps {
  t: TFunction;
  provider: ProviderConfig;
  canEditProtocolAndName: boolean;
  onUpdateProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  onRemoveProvider: (id: string) => void;
  onToggleProviderEnabled: (id: string) => void;
}

export function ProviderDetailHeader({
  t,
  provider,
  canEditProtocolAndName,
  onUpdateProvider,
  onRemoveProvider,
  onToggleProviderEnabled
}: ProviderDetailHeaderProps) {
  const renderStatusBadge = (prov: ProviderConfig) => {
    if (prov.protocol === 'gemini-cli') {
      const ready = Boolean(prov.cliHostReady);
      const isCli = provider.protocol === 'gemini-cli';
  const authReady = isCli
    ? Boolean(provider.cliHostReady)
    : provider.protocol === 'vertex-ai'
      ? Boolean(provider.apiKey?.trim()) ||
        (provider.vertexAuthMode === 'adc-proxy' && Boolean(provider.baseUrl?.trim()))
      : Boolean(provider.apiKey?.trim()) || Boolean(provider.allowEmptyApiKey);
  const switchDisabled = provider.models.length === 0 && !authReady;

  return (
        <span
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
          style={{
            backgroundColor: ready ? 'var(--m3-ok-bg)' : 'var(--m3-warn-bg)',
            color: ready ? 'var(--m3-ok)' : 'var(--m3-warn)'
          }}
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: ready ? 'var(--m3-ok)' : 'var(--m3-warn)' }}
          />
          <span>
            {ready
              ? typeof prov.lastPingMs === 'number'
                ? t('options.models.header.cliReadyWithMs', { ms: prov.lastPingMs })
                : t('options.models.header.cliReady')
              : t('options.models.header.cliDisconnected')}
          </span>
        </span>
      );
    }

    const status = prov.lastPingStatus;
    const isCli = provider.protocol === 'gemini-cli';
  const authReady = isCli
    ? Boolean(provider.cliHostReady)
    : provider.protocol === 'vertex-ai'
      ? Boolean(provider.apiKey?.trim()) ||
        (provider.vertexAuthMode === 'adc-proxy' && Boolean(provider.baseUrl?.trim()))
      : Boolean(provider.apiKey?.trim()) || Boolean(provider.allowEmptyApiKey);
  const switchDisabled = provider.models.length === 0 && !authReady;

  return (
      <span
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
        style={{
          backgroundColor:
            status === 'ok'
              ? 'var(--m3-ok-bg)'
              : status === 'error'
                ? 'var(--m3-err-bg)'
                : 'var(--m3-surface-high)',
          color:
            status === 'ok'
              ? 'var(--m3-ok)'
              : status === 'error'
                ? 'var(--m3-err)'
                : 'var(--m3-text-2)'
        }}
      >
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{
            backgroundColor:
              status === 'ok'
                ? 'var(--m3-ok)'
                : status === 'error'
                  ? 'var(--m3-err)'
                  : 'var(--m3-text-3)'
          }}
        />
        <span>
          {status === 'ok'
            ? t('options.models.header.statusOk', { ms: prov.lastPingMs ?? 0 })
            : status === 'error'
              ? t('options.models.header.statusError')
              : t('options.models.header.statusPending')}
        </span>
      </span>
    );
  };

  const isCli = provider.protocol === 'gemini-cli';
  const authReady = isCli
    ? Boolean(provider.cliHostReady)
    : provider.protocol === 'vertex-ai'
      ? Boolean(provider.apiKey?.trim()) ||
        (provider.vertexAuthMode === 'adc-proxy' && Boolean(provider.baseUrl?.trim()))
      : Boolean(provider.apiKey?.trim()) || Boolean(provider.allowEmptyApiKey);
  const switchDisabled = provider.models.length === 0 && !authReady;

  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[14px] font-bold"
          style={{
            backgroundColor: 'var(--m3-primary-container)',
            color: 'var(--m3-on-primary-container)'
          }}
        >
          {getProviderShort(provider)}
        </span>

        {canEditProtocolAndName ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <input
              type="text"
              value={provider.name}
              onChange={(e) =>
                onUpdateProvider(provider.id, { name: e.target.value })
              }
              aria-label={t('options.models.header.displayNameAria')}
              className="h-9 min-w-[140px] flex-1 rounded-[10px] border border-transparent px-3 text-[13.5px] font-semibold outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-surface-low)',
                color: 'var(--m3-text)'
              }}
            />
            <div className="w-[164px] shrink-0">
              <M3Select
                ariaLabel={t('options.models.header.protocolAria')}
                value={provider.protocol}
                onValueChange={(val) => {
                  const nextProtocol = val as CustomProviderProtocol;
                  const currentBase = (provider.baseUrl ?? '')
                    .trim()
                    .replace(/\/+$/, '');
                  const shouldSyncDefaultBase =
                    !currentBase || PROTOCOL_DEFAULT_BASE_SET.has(currentBase);
                  const patch: Partial<ProviderConfig> = {
                    protocol: nextProtocol
                  };
                  if (shouldSyncDefaultBase) {
                    patch.baseUrl =
                      CUSTOM_PROTOCOL_DEFAULTS[nextProtocol].baseUrl;
                  }
                  if (nextProtocol === 'gemini-api') {
                    patch.allowEmptyApiKey = false;
                  }
                  onUpdateProvider(provider.id, patch);
                }}
                options={[
                  {
                    value: 'openai-compat',
                    label: t('options.models.protocols.openaiCompat')
                  },
                  {
                    value: 'gemini-api',
                    label: t('options.models.protocols.geminiApi')
                  },
                  {
                    value: 'anthropic-compat',
                    label: t('options.models.protocols.anthropicCompat')
                  }
                ]}
              />
            </div>
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[15px] font-semibold text-[var(--m3-text)]">
                {provider.name}
              </span>
              <span
                className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-surface)',
                  color: 'var(--m3-text-2)'
                }}
              >
                {getProtocolLabel(t, provider.protocol)}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--m3-text-3)]">
              {getHeaderSubtitle(provider, t)}
            </div>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {renderStatusBadge(provider)}
        {!provider.isBuiltin ? (
          <button
            type="button"
            onClick={() => onRemoveProvider(provider.id)}
            aria-label={t('options.models.header.deleteProviderAria')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-err)] hover:bg-[var(--m3-err-bg)]"
          >
            <Trash2 size={16} />
          </button>
        ) : null}
        {switchDisabled ? (
          <span className="text-[11px] text-[var(--m3-text-3)]">
            {isCli
              ? t('options.models.header.cliHostAndFetchHint')
              : t('options.models.header.keyAndFetchHint')}
          </span>
        ) : null}
        <M3Switch
          ariaLabel={t('options.models.header.toggleProviderAria')}
          checked={provider.enabled}
          disabled={switchDisabled}
          onCheckedChange={() => onToggleProviderEnabled(provider.id)}
        />
      </div>
    </header>
  );
}
