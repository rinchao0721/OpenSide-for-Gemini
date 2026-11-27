import { useEffect, useState } from 'react';
import type { BridgePairingRequest } from '@gemini-chrome/shared';
import {
  AlertCircle,
  CheckCircle2,
  Link2,
  Loader2,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import { useDocumentLocale, useT } from '../i18n';
import {
  getPairingInfo,
  hasChromeRuntime,
  submitPairingDecision
} from '../lib/chrome';
import { useSettingsStore } from '../stores/settingsStore';

export function PairingApp() {
  useDocumentLocale('common.pageTitle.pairing');
  const { t } = useT();

  const hydrate = useSettingsStore((s) => s.hydrate);
  const mcpBridgeStatus = useSettingsStore((s) => s.mcpBridgeStatus);

  const params = new URLSearchParams(window.location.search);
  const requestId = params.get('requestId')?.trim() || '';
  const queryClientName = params.get('client')?.trim() || '';
  const queryOrigin = params.get('origin')?.trim() || '';

  const [loading, setLoading] = useState(() => hasChromeRuntime());
  const [pairing, setPairing] = useState<BridgePairingRequest | null>(null);
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [decision, setDecision] = useState<'pending' | 'approved' | 'rejected'>(
    'pending'
  );

  useEffect(() => {
    void hydrate();

    if (!hasChromeRuntime()) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);

    void getPairingInfo(requestId || undefined)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok || !res.pairing) {
          setPairing(null);
          setErrorMessage(res.error || t('pages.pairing.errors.expiredOrMissing'));
          return;
        }
        setPairing(res.pairing);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [hydrate, requestId, t]);

  const inExtension = hasChromeRuntime();
  const activeRequestId = pairing?.requestId || requestId;
  const clientName =
    pairing?.clientName || queryClientName || t('pages.pairing.unnamedClient');
  const originLabel =
    pairing?.origin || queryOrigin || `ws://127.0.0.1:${mcpBridgeStatus.wsPort}`;
  const requestInvalid = inExtension && !loading && !pairing;

  const handleDecision = async (approved: boolean) => {
    if (submitting || requestInvalid) return;
    if (!activeRequestId) {
      setErrorMessage(t('pages.pairing.errors.missingRequestId'));
      return;
    }

    const trimmedCode = pairCodeInput.trim();
    if (approved && !trimmedCode) {
      setErrorMessage(t('pages.pairing.errors.missingCode'));
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const res = await submitPairingDecision(
        activeRequestId,
        approved,
        approved ? trimmedCode : undefined
      );
      if (!res.ok) {
        if (res.locked) {
          setDecision('rejected');
        }
        setErrorMessage(res.error || t('pages.pairing.errors.submitFailed'));
        return;
      }
      setDecision(approved ? 'approved' : 'rejected');
    } finally {
      setSubmitting(false);
    }
  };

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
        <div className="mb-4 flex items-center gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px]"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            <Link2 size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
              {t('pages.pairing.title')}
            </h1>
            <p className="mt-0.5 mb-0 text-[12px] text-[var(--m3-text-2)]">
              {t('pages.pairing.subtitle')}
            </p>
          </div>
        </div>

        <div
          className="mb-3 flex flex-col gap-2 rounded-2xl px-3.5 py-3.5"
          style={{ backgroundColor: 'var(--m3-surface-low)' }}
        >
          <label
            htmlFor="pairing-code-input"
            className="text-center text-[11.5px] text-[var(--m3-text-2)]"
          >
            {t('pages.pairing.codePrompt')}
          </label>
          <input
            id="pairing-code-input"
            type="text"
            value={pairCodeInput}
            onChange={(e) => setPairCodeInput(e.target.value)}
            disabled={loading || submitting || requestInvalid || decision !== 'pending'}
            placeholder={t('pages.pairing.codePlaceholder')}
            autoComplete="off"
            spellCheck={false}
            className="h-12 w-full rounded-xl border-2 border-transparent px-3 text-center font-mono text-[20px] font-semibold tracking-[4px] outline-none transition-colors focus:border-[var(--m3-primary)] disabled:opacity-60"
            style={{
              backgroundColor: 'var(--m3-bg)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]">
            <span className="shrink-0 text-[var(--m3-text-2)]">
              {t('pages.pairing.clientLabel')}
            </span>
            <span className="truncate font-semibold text-[var(--m3-text)]" title={clientName}>
              {clientName}
            </span>
          </div>
          <div
            className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]"
            style={{ borderTop: '1px solid var(--m3-outline)' }}
          >
            <span className="shrink-0 text-[var(--m3-text-2)]">
              {t('pages.pairing.endpointLabel')}
            </span>
            <span
              className="truncate font-mono text-[11.5px] text-[var(--m3-primary)]"
              title={originLabel}
            >
              {originLabel}
            </span>
          </div>
        </div>

        {errorMessage ? (
          <div
            className="mt-3 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[11.5px] leading-relaxed"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="mt-3 mb-5 flex items-start gap-2 text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--m3-primary)]" />
          <span>{t('pages.pairing.securityNote')}</span>
        </div>

        {decision === 'pending' ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={loading || submitting || requestInvalid}
              onClick={() => void handleDecision(false)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <span>{t('pages.pairing.reject')}</span>
            </button>
            <button
              type="button"
              disabled={loading || submitting || requestInvalid}
              onClick={() => void handleDecision(true)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-5 text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {submitting || loading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Link2 size={16} />
              )}
              <span>
                {loading
                  ? t('pages.pairing.verifying')
                  : submitting
                    ? t('pages.pairing.submitting')
                    : t('pages.pairing.approve')}
              </span>
            </button>
          </div>
        ) : (
          <div
            className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium"
            style={{
              backgroundColor:
                decision === 'approved' ? 'var(--m3-ok-bg)' : 'var(--m3-err-bg)',
              color: decision === 'approved' ? 'var(--m3-ok)' : 'var(--m3-err)'
            }}
          >
            {decision === 'approved' ? (
              <>
                <CheckCircle2 size={16} className="shrink-0" />
                <span>{t('pages.pairing.approvedMessage')}</span>
              </>
            ) : (
              <>
                <XCircle size={16} className="shrink-0" />
                <span>{t('pages.pairing.rejectedMessage')}</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
