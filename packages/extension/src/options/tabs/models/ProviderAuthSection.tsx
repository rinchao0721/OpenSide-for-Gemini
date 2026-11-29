import { useEffect, useState } from 'react';
import { ExternalLink, Eye, EyeOff } from 'lucide-react';
import type { ProviderConfig } from '@gemini-chrome/shared';
import { M3Select } from '../../../components/M3Select';
import { M3Switch } from '../../../components/M3Switch';
import { M3Tooltip } from '../../../components/M3Tooltip';
import type { TFunction } from '../../../i18n';
import { hasChromeRuntime } from '../../../lib/chrome';
import { CUSTOM_PROTOCOL_DEFAULTS, getEndpointPreview } from './modelUtils';

interface ProviderAuthSectionProps {
  t: TFunction;
  provider: ProviderConfig;
  showKey: boolean;
  onToggleShowKey: () => void;
  supportsEmptyKeyHint: boolean;
  pinging: boolean;
  pingFeedback: { ok: boolean; text: string } | null;
  nativePermissionGranted: boolean;
  grantingPermission: boolean;
  onUpdateProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  onPing: (providerId: string) => void;
  onGrantNativePermission: () => void;
}

export function ProviderAuthSection({
  t,
  provider,
  showKey,
  onToggleShowKey,
  supportsEmptyKeyHint,
  pinging,
  pingFeedback,
  nativePermissionGranted,
  grantingPermission,
  onUpdateProvider,
  onPing,
  onGrantNativePermission
}: ProviderAuthSectionProps) {
  const [openingLoginPage, setOpeningLoginPage] = useState(false);
  const [webTabFeedback, setWebTabFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    setOpeningLoginPage(false);
    setWebTabFeedback(null);
  }, [provider.id]);

  // 仅在实验性网页桥接构建开启时动态导入，确保纯净构建彻底剥离引用
  const handleOpenWebBridgeLogin = async () => {
    if (
      typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
      __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
    ) {
      if (openingLoginPage) return;
      setOpeningLoginPage(true);
      setWebTabFeedback(null);
      try {
        const mod = (await import('../../../llm/providers/geminiWebBridgeProvider')) as {
          openOrFocusWebBridgeTab?: () => Promise<unknown>;
        };
        if (typeof mod.openOrFocusWebBridgeTab !== 'function') {
          setWebTabFeedback({
            ok: false,
            text: t('options.models.webBridge.openUnavailable', {
              domain: 'gemini.google.com'
            })
          });
          return;
        }
        const res = (await mod.openOrFocusWebBridgeTab()) as
          | {
              tabId?: number | null;
              opened?: boolean;
              state?: 'ready' | 'needs_login' | 'opened';
            }
          | null
          | undefined;
        if (!res || typeof res !== 'object' || typeof res.tabId !== 'number') {
          setWebTabFeedback({
            ok: false,
            text: t('options.models.webBridge.openFailed', {
              domain: 'gemini.google.com'
            })
          });
          return;
        }
        setWebTabFeedback({
          ok: true,
          text: t(
            res.state === 'ready'
              ? 'options.models.webBridge.readyHint'
              : 'options.models.webBridge.openedGuideHint',
            { domain: 'gemini.google.com' }
          )
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message.trim() : String(err).trim();
        setWebTabFeedback({
          ok: false,
          text:
            detail ||
            t('options.models.webBridge.openFailed', {
              domain: 'gemini.google.com'
            })
        });
      } finally {
        setOpeningLoginPage(false);
      }
    }
  };

  return (
    <>
      {(provider.protocol === 'gemini-api' ||
        provider.protocol === 'openai-compat' ||
        provider.protocol === 'anthropic-compat') && (
        <section
          className="flex flex-col gap-3 rounded-[16px] p-4"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[14px] font-semibold text-[var(--m3-text)]">
              {t('options.models.auth.sectionTitle')}
            </span>
            {provider.protocol === 'gemini-api' ? (
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium no-underline"
                style={{
                  backgroundColor: 'var(--m3-primary-container)',
                  color: 'var(--m3-on-primary-container)'
                }}
              >
                <span>{t('options.models.auth.getAiStudioKey')}</span>
                <ExternalLink size={12} />
              </a>
            ) : null}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.auth.apiKeyLabel')}
                {supportsEmptyKeyHint ? (
                  <span className="ml-1.5 font-normal text-[var(--m3-ok)]">
                    {t('options.models.auth.localKeyOptionalHint')}
                  </span>
                ) : null}
              </label>
              {provider.protocol !== 'gemini-api' ? (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--m3-text-2)]">
                  <span>{t('options.models.auth.allowEmptyKey')}</span>
                  <M3Switch
                    ariaLabel={t('options.models.auth.allowEmptyKey')}
                    checked={Boolean(provider.allowEmptyApiKey)}
                    onCheckedChange={(v) =>
                      onUpdateProvider(provider.id, {
                        allowEmptyApiKey: v
                      })
                    }
                  />
                </label>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={provider.apiKey ?? ''}
                onChange={(e) =>
                  onUpdateProvider(provider.id, { apiKey: e.target.value })
                }
                placeholder={
                  supportsEmptyKeyHint
                    ? t('options.models.placeholders.apiKeyLocalOptional')
                    : CUSTOM_PROTOCOL_DEFAULTS[provider.protocol].keyPlaceholder
                }
                className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              />
              <M3Tooltip
                label={
                  showKey
                    ? t('options.models.auth.hideKey')
                    : t('options.models.auth.showKey')
                }
              >
                <button
                  type="button"
                  aria-label={
                    showKey
                      ? t('options.models.auth.hideKey')
                      : t('options.models.auth.showKey')
                  }
                  onClick={onToggleShowKey}
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-highest)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </M3Tooltip>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.auth.baseUrlLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={provider.baseUrl ?? ''}
                onChange={(e) =>
                  onUpdateProvider(provider.id, { baseUrl: e.target.value })
                }
                placeholder={
                  CUSTOM_PROTOCOL_DEFAULTS[provider.protocol].baseUrl
                }
                className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              />
              <button
                type="button"
                disabled={pinging}
                onClick={() => onPing(provider.id)}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--m3-surface-high)',
                  color: 'var(--m3-text)'
                }}
              >
                {pinging
                  ? t('options.models.auth.testing')
                  : t('options.models.auth.testConnection')}
              </button>
            </div>
          </div>

          <div
            className="break-all rounded-[10px] px-3 py-2 font-mono text-[11px] text-[var(--m3-text-2)]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            {t('options.models.auth.endpointPreview', {
              url: getEndpointPreview(provider)
            })}
          </div>

          {pingFeedback ? (
            <div
              className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
              style={{
                backgroundColor: pingFeedback.ok
                  ? 'var(--m3-ok-bg)'
                  : 'var(--m3-err-bg)',
                color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
              }}
            >
              {pingFeedback.text}
            </div>
          ) : null}
        </section>
      )}

      {provider.protocol === 'vertex-ai' && (
        <section
          className="flex flex-col gap-3 rounded-[16px] p-4"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('options.models.vertex.sectionTitle')}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.vertex.projectIdLabel')}
              </label>
              <input
                type="text"
                value={provider.gcpProjectId ?? ''}
                onChange={(e) =>
                  onUpdateProvider(provider.id, {
                    gcpProjectId: e.target.value
                  })
                }
                className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.vertex.regionLabel')}
              </label>
              <M3Select
                ariaLabel={t('options.models.vertex.regionAria')}
                value={provider.gcpLocation ?? 'us-central1'}
                onValueChange={(val) =>
                  onUpdateProvider(provider.id, { gcpLocation: val })
                }
                options={[
                  { value: 'us-central1', label: 'us-central1' },
                  { value: 'asia-northeast1', label: 'asia-northeast1' },
                  { value: 'europe-west4', label: 'europe-west4' },
                  { value: 'global', label: 'global' }
                ]}
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.vertex.bearerTokenLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                type={showKey ? 'text' : 'password'}
                value={provider.apiKey ?? ''}
                onChange={(e) =>
                  onUpdateProvider(provider.id, { apiKey: e.target.value })
                }
                placeholder={t('options.models.placeholders.gcpAccessToken')}
                className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              />
              <M3Tooltip
                label={
                  showKey
                    ? t('options.models.auth.hideKey')
                    : t('options.models.auth.showKey')
                }
              >
                <button
                  type="button"
                  aria-label={
                    showKey
                      ? t('options.models.auth.hideKey')
                      : t('options.models.auth.showKey')
                  }
                  onClick={onToggleShowKey}
                  className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 transition-colors hover:bg-[var(--m3-surface-highest)]"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </M3Tooltip>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.vertex.proxyBaseUrlLabel')}
            </label>
            <input
              type="text"
              value={provider.baseUrl ?? ''}
              onChange={(e) =>
                onUpdateProvider(provider.id, { baseUrl: e.target.value })
              }
              placeholder={t('options.models.placeholders.vertexProxyUrl')}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-[180px] flex-1">
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.models.vertex.authModeLabel')}
              </label>
              <M3Select
                ariaLabel={t('options.models.vertex.authModeAria')}
                value={provider.vertexAuthMode ?? 'adc-proxy'}
                onValueChange={(val) =>
                  onUpdateProvider(provider.id, {
                    vertexAuthMode: val as 'adc-proxy' | 'bearer-token'
                  })
                }
                options={[
                  {
                    value: 'adc-proxy',
                    label: t('options.models.vertex.authModeAdcProxy')
                  },
                  {
                    value: 'bearer-token',
                    label: t('options.models.vertex.authModeBearerToken')
                  }
                ]}
              />
            </div>
            <button
              type="button"
              disabled={pinging}
              onClick={() => onPing(provider.id)}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              {pinging
                ? t('options.models.auth.testing')
                : t('options.models.auth.testConnection')}
            </button>
          </div>

          {pingFeedback ? (
            <div
              className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
              style={{
                backgroundColor: pingFeedback.ok
                  ? 'var(--m3-ok-bg)'
                  : 'var(--m3-err-bg)',
                color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
              }}
            >
              {pingFeedback.text}
            </div>
          ) : null}
        </section>
      )}

      {provider.protocol === 'gemini-cli' && (
        <section
          className="flex flex-col gap-3 rounded-[16px] p-4"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[14px] font-semibold text-[var(--m3-text)]">
                {t('options.models.cli.sectionTitle')}
              </div>
              <div className="mt-0.5 text-[11.5px] text-[var(--m3-text-2)]">
                {provider.cliAccountHint || t('options.models.cli.defaultHint')}
              </div>
            </div>
            <button
              type="button"
              disabled={pinging}
              onClick={() => onPing(provider.id)}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              {pinging
                ? t('options.models.cli.probing')
                : t('options.models.cli.retest')}
            </button>
          </div>
          {hasChromeRuntime() && !nativePermissionGranted ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] px-3.5 py-2.5"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text-2)'
              }}
            >
              <span className="min-w-0 flex-1 text-[12px] leading-relaxed">
                {t('options.models.cli.permissionHint')}
              </span>
              <button
                type="button"
                disabled={grantingPermission}
                onClick={onGrantNativePermission}
                className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12px] font-medium disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                {grantingPermission
                  ? t('options.models.cli.granting')
                  : t('options.models.cli.grantPermission')}
              </button>
            </div>
          ) : null}
          {pingFeedback ? (
            <div
              className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
              style={{
                backgroundColor: pingFeedback.ok
                  ? 'var(--m3-ok-bg)'
                  : 'var(--m3-warn-bg)',
                color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-warn)'
              }}
            >
              {pingFeedback.text}
            </div>
          ) : null}
        </section>
      )}

      {typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
        provider.protocol === 'gemini-web-experimental' && (
          <section
            className="flex flex-col gap-3 rounded-[16px] p-4"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14px] font-semibold text-[var(--m3-text)]">
                {t('options.models.webBridge.sectionTitle')}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={openingLoginPage}
                  onClick={() => void handleOpenWebBridgeLogin()}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-primary-container)',
                    color: 'var(--m3-on-primary-container)'
                  }}
                >
                  <ExternalLink size={13} />
                  <span>
                    {openingLoginPage
                      ? t('options.models.webBridge.openingLoginPage')
                      : t('options.models.webBridge.openLoginPage')}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={pinging}
                  onClick={() => {
                    setWebTabFeedback(null);
                    onPing(provider.id);
                  }}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full border-0 px-4 text-[12.5px] font-medium disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  {pinging
                    ? t('options.models.webBridge.testing')
                    : t('options.models.webBridge.retest')}
                </button>
              </div>
            </div>

            <div
              className="rounded-[12px] px-3.5 py-2.5 text-[12px] leading-relaxed"
              style={{
                backgroundColor: 'var(--m3-warn-bg)',
                color: 'var(--m3-warn)'
              }}
            >
              {t('options.models.webBridgeNotice', { domain: 'gemini.google.com' })}
            </div>

            {webTabFeedback ? (
              <div
                className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                style={{
                  backgroundColor: webTabFeedback.ok
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-err-bg)',
                  color: webTabFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
                }}
              >
                {webTabFeedback.text}
              </div>
            ) : null}

            {pingFeedback ? (
              <div
                className="rounded-[10px] px-3 py-2 text-[11.5px] leading-relaxed break-words"
                style={{
                  backgroundColor: pingFeedback.ok
                    ? 'var(--m3-ok-bg)'
                    : 'var(--m3-err-bg)',
                  color: pingFeedback.ok ? 'var(--m3-ok)' : 'var(--m3-err)'
                }}
              >
                {pingFeedback.text}
              </div>
            ) : null}
          </section>
        )}
    </>
  );
}
