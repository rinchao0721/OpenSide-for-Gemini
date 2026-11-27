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
import { GeminiLogo } from '../components/GeminiLogo';
import {
  getPairingInfo,
  hasChromeRuntime,
  submitPairingDecision
} from '../lib/chrome';
import { useSettingsStore } from '../stores/settingsStore';

export function PairingApp() {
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
          setErrorMessage(
            res.error || '配对请求已过期或不存在，请在外部客户端重新发起连接。'
          );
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
  }, [hydrate, requestId]);

  const inExtension = hasChromeRuntime();
  const activeRequestId = pairing?.requestId || requestId;
  const clientName = pairing?.clientName || queryClientName || '未命名客户端';
  const originLabel =
    pairing?.origin || queryOrigin || `ws://127.0.0.1:${mcpBridgeStatus.wsPort}`;
  const requestInvalid = inExtension && !loading && !pairing;

  const handleDecision = async (approved: boolean) => {
    if (submitting || requestInvalid) return;
    if (!activeRequestId) {
      setErrorMessage('缺少配对请求编号，无法提交决策。');
      return;
    }

    const trimmedCode = pairCodeInput.trim();
    if (approved && !trimmedCode) {
      setErrorMessage('请输入 MCP 客户端终端中显示的配对码。');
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
        setErrorMessage(res.error || '提交配对决策失败，请确认宿主连接状态。');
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
        className="w-full max-w-[440px] rounded-2xl p-6"
        style={{
          backgroundColor: 'var(--m3-bg)',
          border: '1px solid var(--m3-outline)',
          boxShadow: 'var(--m3-shadow-shell)'
        }}
      >
        <div className="mb-4 flex items-center gap-2.5">
          <GeminiLogo size={20} />
          <div>
            <h1 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
              外部 MCP 客户端配对请求
            </h1>
            <p className="m-0 text-[11.5px] text-[var(--m3-text-2)]">
              本地进程请求建立浏览器自动化桥接通道
            </p>
          </div>
        </div>

        <div
          className="mb-4 flex flex-col gap-2 rounded-xl p-3.5 text-[12px]"
          style={{ backgroundColor: 'var(--m3-surface)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--m3-text-2)]">请求客户端</span>
            <span className="font-semibold text-[var(--m3-text)]">
              {clientName}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--m3-text-2)]">本地连接端点</span>
            <span className="font-mono text-[11px] text-[var(--m3-primary)]">
              {originLabel}
            </span>
          </div>
          <div className="flex flex-col gap-1.5 pt-1">
            <label
              htmlFor="pairing-code-input"
              className="text-[var(--m3-text-2)]"
            >
              请输入 MCP 客户端终端中显示的配对码
            </label>
            <input
              id="pairing-code-input"
              type="text"
              value={pairCodeInput}
              onChange={(e) => setPairCodeInput(e.target.value)}
              disabled={loading || submitting || requestInvalid || decision !== 'pending'}
              placeholder="例如 GMC-1234"
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full rounded-lg px-3 font-mono text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)',
                border: '1px solid var(--m3-outline)'
              }}
            />
          </div>
        </div>

        {errorMessage ? (
          <div
            className="mb-4 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[11.5px] leading-relaxed"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div
          className="mb-5 flex items-start gap-2 rounded-xl p-3 text-[11.5px] leading-relaxed"
          style={{ backgroundColor: 'var(--m3-surface-low)', color: 'var(--m3-text-2)' }}
        >
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--m3-primary)]" />
          <span>
            批准后，该客户端仅可操作受控标签页，本地高危域名黑名单与站点点击审批策略仍持续生效。
          </span>
        </div>

        {decision === 'pending' ? (
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={loading || submitting || requestInvalid}
              onClick={() => void handleDecision(false)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <XCircle size={14} />
              <span>拒绝连接</span>
            </button>
            <button
              type="button"
              disabled={loading || submitting || requestInvalid}
              onClick={() => void handleDecision(true)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              {submitting || loading ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Link2 size={14} />
              )}
              <span>{loading ? '核验中...' : submitting ? '提交中...' : '批准配对'}</span>
            </button>
          </div>
        ) : (
          <div
            className="flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor:
                decision === 'approved' ? 'var(--m3-ok-bg)' : 'var(--m3-err-bg)',
              color: decision === 'approved' ? 'var(--m3-ok)' : 'var(--m3-err)'
            }}
          >
            {decision === 'approved' ? (
              <>
                <CheckCircle2 size={16} />
                <span>已批准配对，你可以返回客户端继续执行任务。</span>
              </>
            ) : (
              <>
                <XCircle size={16} />
                <span>已拒绝此次连接请求，未授予浏览器控制权限。</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
