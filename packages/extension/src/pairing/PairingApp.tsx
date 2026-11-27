import { useEffect, useState } from 'react';
import { CheckCircle2, Link2, ShieldCheck, XCircle } from 'lucide-react';
import { GeminiLogo } from '../components/GeminiLogo';
import { useSettingsStore } from '../stores/settingsStore';

export function PairingApp() {
  const hydrate = useSettingsStore((s) => s.hydrate);
  const mcpBridgeStatus = useSettingsStore((s) => s.mcpBridgeStatus);
  const [decision, setDecision] = useState<'pending' | 'approved' | 'rejected'>(
    'pending'
  );

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const params = new URLSearchParams(window.location.search);
  const clientName = params.get('client') || 'Gemini CLI';
  const originLabel = params.get('origin') || `ws://127.0.0.1:${mcpBridgeStatus.wsPort}`;
  const pairCode = params.get('code') || 'GMC-4829';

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
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--m3-text-2)]">配对验证码</span>
            <span className="rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold" style={{ backgroundColor: 'var(--m3-bg)' }}>
              {pairCode}
            </span>
          </div>
        </div>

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
              onClick={() => setDecision('rejected')}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12px] font-medium"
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
              onClick={() => setDecision('approved')}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-5 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary)',
                color: 'var(--m3-on-primary)'
              }}
            >
              <Link2 size={14} />
              <span>批准配对</span>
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
