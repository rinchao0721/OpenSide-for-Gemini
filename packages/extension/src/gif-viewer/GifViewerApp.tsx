import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Film,
  Trash2
} from 'lucide-react';
import {
  GIF_EXPORTS_STORAGE_KEY,
  type GifExportRecord
} from '@gemini-chrome/shared';
import { GeminiLogo } from '../components/GeminiLogo';
import { M3Select } from '../components/M3Select';
import {
  useDocumentLocale,
  useT,
  type Locale,
  type UiLanguagePref
} from '../i18n';
import { hasChromeStorage } from '../lib/chrome';
import { useSettingsStore, type ThemeMode } from '../stores/settingsStore';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0 s';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatDateTime(ts: number, locale: Locale, fallback: string): string {
  if (!Number.isFinite(ts) || ts <= 0) return fallback;
  try {
    return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(new Date(ts));
  } catch {
    return fallback;
  }
}

function normalizeRecords(raw: unknown): GifExportRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is GifExportRecord =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as GifExportRecord).id === 'string' &&
        typeof (item as GifExportRecord).dataUrl === 'string'
    )
    .sort((a, b) => b.createdAt - a.createdAt);
}

async function readGifExports(): Promise<GifExportRecord[]> {
  if (hasChromeStorage()) {
    try {
      const result = await chrome.storage.local.get(GIF_EXPORTS_STORAGE_KEY);
      return normalizeRecords(result?.[GIF_EXPORTS_STORAGE_KEY]);
    } catch {
      // 降级读取本地存储
    }
  }
  try {
    const raw = localStorage.getItem(GIF_EXPORTS_STORAGE_KEY);
    return raw ? normalizeRecords(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

async function writeGifExports(records: GifExportRecord[]): Promise<void> {
  if (hasChromeStorage()) {
    try {
      await chrome.storage.local.set({ [GIF_EXPORTS_STORAGE_KEY]: records });
      return;
    } catch {
      // 降级写入本地存储
    }
  }
  try {
    localStorage.setItem(GIF_EXPORTS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // 忽略配额异常
  }
}

export function GifViewerApp() {
  useDocumentLocale('common.pageTitle.gifViewer');
  const { t, locale } = useT();

  const hydrate = useSettingsStore((s) => s.hydrate);
  const themeMode = useSettingsStore((s) => s.themeMode);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const uiLanguage = useSettingsStore((s) => s.uiLanguage);
  const setUiLanguage = useSettingsStore((s) => s.setUiLanguage);

  const [records, setRecords] = useState<GifExportRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('id')?.trim() || '';
  });
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const list = await readGifExports();
    setRecords(list);
    setSelectedId((prev) => {
      if (prev && list.some((r) => r.id === prev)) return prev;
      return list[0]?.id ?? '';
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    void hydrate();
    void loadAll();

    if (hasChromeStorage() && chrome.storage.onChanged) {
      const listener = (
        changes: Record<string, chrome.storage.StorageChange>,
        areaName: string
      ) => {
        if (areaName !== 'local' || !changes[GIF_EXPORTS_STORAGE_KEY]) return;
        const nextList = normalizeRecords(changes[GIF_EXPORTS_STORAGE_KEY].newValue);
        setRecords(nextList);
        setSelectedId((prev) =>
          prev && nextList.some((r) => r.id === prev) ? prev : (nextList[0]?.id ?? '')
        );
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    }
    return undefined;
  }, [hydrate, loadAll]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const activeRecord =
    records.find((r) => r.id === selectedId) ?? records[0] ?? null;

  const handleDownload = (record: GifExportRecord) => {
    const filename = `gemini-chrome-${record.id}.gif`;
    try {
      const anchor = document.createElement('a');
      anchor.href = record.dataUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showNotice(t('pages.gifViewer.notice.downloadStarted', { filename }));
    } catch {
      showNotice(t('pages.gifViewer.notice.downloadFailed'));
    }
  };

  const handleDeleteOne = async (id: string) => {
    const next = records.filter((r) => r.id !== id);
    await writeGifExports(next);
    setRecords(next);
    setSelectedId((prev) => (prev === id ? (next[0]?.id ?? '') : prev));
    showNotice(t('pages.gifViewer.notice.deletedOne'));
  };

  const handleClearAll = async () => {
    await writeGifExports([]);
    setRecords([]);
    setSelectedId('');
    showNotice(t('pages.gifViewer.notice.clearedAll'));
  };

  return (
    <div
      className="min-h-full w-full px-4 py-6"
      style={{
        backgroundColor: 'var(--m3-surface-low)',
        color: 'var(--m3-text)'
      }}
    >
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4">
        <header className="flex flex-wrap items-center gap-2.5">
          <GeminiLogo size={22} />
          <h1 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
            {t('pages.gifViewer.title')}
          </h1>
          <div className="flex-1" />
          <div className="w-[140px]">
            <M3Select
              ariaLabel={t('common.language.label')}
              value={uiLanguage}
              onValueChange={(v) => setUiLanguage(v as UiLanguagePref)}
              options={[
                { value: 'system', label: t('common.language.system') },
                { value: 'zh', label: t('common.language.zh') },
                { value: 'en', label: t('common.language.en') }
              ]}
            />
          </div>
          <div className="w-[120px]">
            <M3Select
              ariaLabel={t('common.theme.label')}
              value={themeMode}
              onValueChange={(v) => setThemeMode(v as ThemeMode)}
              options={[
                { value: 'system', label: t('common.theme.system') },
                { value: 'light', label: t('common.theme.lightShort') },
                { value: 'dark', label: t('common.theme.darkShort') }
              ]}
            />
          </div>
        </header>

        {loading ? (
          <div
            className="flex h-64 items-center justify-center rounded-[20px] text-[12.5px] text-[var(--m3-text-2)]"
            style={{
              backgroundColor: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-shell)'
            }}
          >
            {t('pages.gifViewer.loading')}
          </div>
        ) : activeRecord ? (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div
              className="min-w-0 rounded-[20px] p-3"
              style={{
                backgroundColor: 'var(--m3-bg)',
                boxShadow: 'var(--m3-shadow-shell)'
              }}
            >
              <div
                className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-xl"
                style={{ backgroundColor: 'var(--m3-surface)' }}
              >
                <img
                  src={activeRecord.dataUrl}
                  alt={t('pages.gifViewer.altReplay', { id: activeRecord.id })}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>

            <div
              className="flex flex-col rounded-[20px] p-4"
              style={{
                backgroundColor: 'var(--m3-bg)',
                boxShadow: 'var(--m3-shadow-shell)'
              }}
            >
              <div className="mb-1.5 font-mono text-[14px] font-semibold text-[var(--m3-text)]">
                {activeRecord.width} × {activeRecord.height}
              </div>

              <div className="flex items-center justify-between gap-2 py-2 text-[12.5px]">
                <span className="text-[var(--m3-text-2)]">
                  {t('pages.gifViewer.framesLabel')}
                </span>
                <span className="font-semibold text-[var(--m3-text)]">
                  {activeRecord.frameCount}
                </span>
              </div>
              <div
                className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                style={{ borderTop: '1px solid var(--m3-outline)' }}
              >
                <span className="text-[var(--m3-text-2)]">
                  {t('pages.gifViewer.durationLabel')}
                </span>
                <span className="font-semibold text-[var(--m3-text)]">
                  {formatDuration(activeRecord.durationMs)}
                </span>
              </div>
              <div
                className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                style={{ borderTop: '1px solid var(--m3-outline)' }}
              >
                <span className="text-[var(--m3-text-2)]">
                  {t('pages.gifViewer.sizeLabel')}
                </span>
                <span className="font-mono font-semibold text-[var(--m3-text)]">
                  {formatBytes(activeRecord.byteSize)}
                </span>
              </div>
              <div
                className="flex items-center justify-between gap-2 py-2 text-[12.5px]"
                style={{ borderTop: '1px solid var(--m3-outline)' }}
              >
                <span className="text-[var(--m3-text-2)]">
                  {t('pages.gifViewer.createdLabel')}
                </span>
                <span className="font-semibold text-[var(--m3-text)]">
                  {formatDateTime(
                    activeRecord.createdAt,
                    locale,
                    t('pages.gifViewer.unknownTime')
                  )}
                </span>
              </div>

              <div className="flex-1" />

              <button
                type="button"
                onClick={() => handleDownload(activeRecord)}
                className="mt-3 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-[12.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-primary)',
                  color: 'var(--m3-on-primary)'
                }}
              >
                <Download size={16} />
                <span>{t('pages.gifViewer.download')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteOne(activeRecord.id)}
                className="mt-1 inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 bg-transparent text-[12.5px] font-medium text-[var(--m3-err)] hover:bg-[var(--m3-err-bg)]"
              >
                <Trash2 size={16} />
                <span>{t('pages.gifViewer.delete')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            className="flex flex-col items-center justify-center gap-2 rounded-[20px] px-6 py-14 text-center"
            style={{
              backgroundColor: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-shell)'
            }}
          >
            <Film size={28} className="text-[var(--m3-text-3)]" />
            <div className="text-[14px] font-semibold text-[var(--m3-text)]">
              {t('pages.gifViewer.emptyTitle')}
            </div>
            <div className="max-w-[400px] text-[12px] leading-relaxed text-[var(--m3-text-2)]">
              {t('pages.gifViewer.emptyDesc')}
            </div>
          </div>
        )}

        {records.length > 0 ? (
          <section className="flex flex-col gap-2.5 pt-1">
            <div className="flex items-center gap-2">
              <span className="text-[12.5px] font-semibold text-[var(--m3-text)]">
                {t('pages.gifViewer.recentTitle')}
              </span>
              <span className="text-[11px] text-[var(--m3-text-3)]">
                {t('pages.gifViewer.recentCount', { count: records.length })}
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => void handleClearAll()}
                className="cursor-pointer border-0 bg-transparent p-0 text-[12px] font-medium text-[var(--m3-text-2)] hover:text-[var(--m3-err)]"
              >
                {t('pages.gifViewer.clearAll')}
              </button>
            </div>
            <div className="flex gap-2.5 overflow-x-auto p-1 -m-1">
              {records.map((item) => {
                const isSelected = activeRecord?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    title={`${item.width}×${item.height} · ${formatDateTime(
                      item.createdAt,
                      locale,
                      t('pages.gifViewer.unknownTime')
                    )}`}
                    className="aspect-[16/10] w-[112px] flex-none cursor-pointer overflow-hidden rounded-xl border-0 p-0"
                    style={{
                      backgroundColor: 'var(--m3-bg)',
                      boxShadow: isSelected
                        ? '0 0 0 2px var(--m3-primary)'
                        : 'var(--m3-shadow-shell)'
                    }}
                  >
                    <img
                      src={item.dataUrl}
                      alt={t('pages.gifViewer.altReplay', { id: item.id })}
                      className="h-full w-full object-cover"
                    />
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {notice ? (
          <div
            className="pointer-events-none fixed bottom-6 left-1/2 -translate-x-1/2 rounded-full px-4 py-1.5 text-[11.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-text)',
              color: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-pop)'
            }}
          >
            {notice}
          </div>
        ) : null}
      </div>
    </div>
  );
}
