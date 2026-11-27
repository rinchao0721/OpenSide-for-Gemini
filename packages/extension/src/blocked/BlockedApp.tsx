import { useEffect } from 'react';
import { ArrowLeft, Settings, ShieldAlert } from 'lucide-react';
import { GeminiLogo } from '../components/GeminiLogo';
import { openExtensionOptionsPage } from '../lib/chrome';
import { useSettingsStore } from '../stores/settingsStore';

export function BlockedApp() {
  const hydrate = useSettingsStore((s) => s.hydrate);
  const blockedDomains = useSettingsStore((s) => s.security.blockedDomains);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const params = new URLSearchParams(window.location.search);
  const targetDomain = params.get('domain') || 'bank.example.com';
  const matchedRule = params.get('rule') || blockedDomains[0] || '*.bank.*';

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
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GeminiLogo size={18} />
            <span className="text-[12.5px] font-semibold text-[var(--m3-text-2)]">
              Gemini for Chrome 安全网关
            </span>
          </div>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            本地硬拦截
          </span>
        </div>

        <div className="mb-4 flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--m3-err-bg)',
              color: 'var(--m3-err)'
            }}
          >
            <ShieldAlert size={20} />
          </div>
          <div>
            <h1 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
              当前页面已受安全策略保护
            </h1>
            <p className="mt-1 mb-0 text-[12px] leading-relaxed text-[var(--m3-text-2)]">
              目标域名{' '}
              <span className="font-mono font-semibold text-[var(--m3-text)]">
                {targetDomain}
              </span>{' '}
              命中本地高危黑名单规则{' '}
              <span className="font-mono text-[var(--m3-err)]">{matchedRule}</span>
              ，已禁止读取 DOM、截图采样与脚本注入。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => window.history.back()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            <ArrowLeft size={14} />
            <span>返回上一页</span>
          </button>
          <button
            type="button"
            onClick={openExtensionOptionsPage}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            <Settings size={14} />
            <span>打开安全设置</span>
          </button>
        </div>
      </div>
    </div>
  );
}
