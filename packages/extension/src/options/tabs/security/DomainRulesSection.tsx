import { X } from 'lucide-react';
import type { TFunction } from '../../../i18n';

interface DomainRulesSectionProps {
  t: TFunction;
  blockedDomains: string[];
  allowedDomains: string[];
  newRule: string;
  onNewRuleChange: (val: string) => void;
  onAddRule: () => void;
  onRemoveBlockedDomain: (domain: string) => void;
  onRemoveAllowedDomain: (domain: string) => void;
}

export function DomainRulesSection({
  t,
  blockedDomains,
  allowedDomains,
  newRule,
  onNewRuleChange,
  onAddRule,
  onRemoveBlockedDomain,
  onRemoveAllowedDomain
}: DomainRulesSectionProps) {
  return (
    <>
      {/* 本地高危域名黑名单 */}
      <section
        className="flex flex-col gap-2.5 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.blacklist.title')}
        </h2>
        <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
          {t('optionsMore.security.blacklist.subtitle')}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {blockedDomains.map((domain) => (
            <span
              key={domain}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11.5px]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            >
              <span>{domain}</span>
              <button
                type="button"
                onClick={() => onRemoveBlockedDomain(domain)}
                aria-label={t('optionsMore.security.blacklist.removeAria', {
                  domain
                })}
                className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
              >
                <X size={13} />
              </button>
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newRule}
            onChange={(e) => onNewRuleChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onAddRule();
            }}
            placeholder={t('optionsMore.security.blacklist.placeholder')}
            className="h-9 min-w-0 flex-1 rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
          <button
            type="button"
            onClick={onAddRule}
            className="h-9 shrink-0 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('optionsMore.security.blacklist.addRule')}
          </button>
        </div>
      </section>

      {/* 已授权白名单 */}
      <section
        className="flex flex-col gap-2.5 rounded-2xl p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <h2 className="m-0 text-[14px] font-semibold text-[var(--m3-text)]">
          {t('optionsMore.security.allowlist.title')}
        </h2>
        {allowedDomains.length === 0 ? (
          <div className="text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
            {t('optionsMore.security.allowlist.empty')}
          </div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {allowedDomains.map((domain) => (
              <span
                key={domain}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[11.5px]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              >
                <span>{domain}</span>
                <button
                  type="button"
                  onClick={() => onRemoveAllowedDomain(domain)}
                  aria-label={t('optionsMore.security.allowlist.removeAria', {
                    domain
                  })}
                  className="inline-flex cursor-pointer items-center border-0 bg-transparent p-0 text-[var(--m3-text-3)] hover:text-[var(--m3-err)]"
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
