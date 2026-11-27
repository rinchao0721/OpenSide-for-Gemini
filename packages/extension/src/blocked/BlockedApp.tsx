import { useEffect } from 'react';
import { ArrowLeft, Settings, ShieldX } from 'lucide-react';
import { GeminiLogo } from '../components/GeminiLogo';
import { useDocumentLocale, useT } from '../i18n';
import { openExtensionOptionsPage } from '../lib/chrome';
import { useSettingsStore } from '../stores/settingsStore';

export function BlockedApp() {
  useDocumentLocale('common.pageTitle.blocked');
  const { t } = useT();

  const hydrate = useSettingsStore((s) => s.hydrate);
  const blockedDomains = useSettingsStore((s) => s.security.blockedDomains);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const params = new URLSearchParams(window.location.search);
  const targetDomain =
    params.get('domain')?.trim() || t('pages.blocked.fallbackDomain');
  const matchedRule =
    params.get('rule')?.trim() ||
    blockedDomains[0] ||
    t('pages.blocked.fallbackRule');

  return (
    <div
      className="flex min-h-full w-full items-center justify-center p-4"
      style={{ backgroundColor: 'var(--m3-surface-low)', color: 'var(--m3-text)' }}
    >
      <div
        className="w-full max-w-[440px] rounded-[20px] p-6"
        style={{
          backgroundColor: 'var(--m3-bg)',
          boxShadow: 'var(--m3-shadow-shell)'
        }}
      >
        <div className="mb-4 flex items-center gap-2">
          <GeminiLogo size={18} />
          <span className="text-[13px] font-semibold text-[var(--m3-text-2)]">
            {t('common.appName')}
          </span>
        </div>

        <div
          className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--m3-err-bg)',
            color: 'var(--m3-err)'
          }}
        >
          <ShieldX size={22} />
        </div>

        <h1 className="mt-0 mb-1.5 text-[17px] font-semibold text-[var(--m3-text)]">
          {t('pages.blocked.title')}
        </h1>
        <p className="mt-0 mb-3.5 text-[12.5px] leading-relaxed text-[var(--m3-text-2)]">
          {t('pages.blocked.description')}
        </p>

        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]">
            <span className="shrink-0 text-[var(--m3-text-2)]">
              {t('pages.blocked.siteLabel')}
            </span>
            <span
              className="truncate font-mono font-semibold text-[var(--m3-text)]"
              title={targetDomain}
            >
              {targetDomain}
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]"
            style={{ borderTop: '1px solid var(--m3-outline)' }}
          >
            <span className="shrink-0 text-[var(--m3-text-2)]">
              {t('pages.blocked.ruleLabel')}
            </span>
            <span
              className="truncate font-mono text-[var(--m3-err)]"
              title={matchedRule}
            >
              {matchedRule}
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => window.history.back()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            <ArrowLeft size={16} />
            <span>{t('pages.blocked.back')}</span>
          </button>
          <button
            type="button"
            onClick={() => openExtensionOptionsPage('security')}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            <Settings size={16} />
            <span>{t('pages.blocked.securitySettings')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
