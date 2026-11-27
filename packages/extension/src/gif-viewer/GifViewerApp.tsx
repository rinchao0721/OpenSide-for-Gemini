import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Download,
  Film,
  HardDrive,
  Layers,
  Moon,
  Sun,
  Trash2
} from 'lucide-react';
import {
  GIF_EXPORTS_STORAGE_KEY,
  type GifExportRecord
} from '@gemini-chrome/shared';
import { GeminiLogo } from '../components/GeminiLogo';
import { hasChromeStorage } from '../lib/chrome';
import { useSettingsStore } from '../stores/settingsStore';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDateTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知时间';
  try {
    return new Date(ts).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return '未知时间';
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
  const hydrate = useSettingsStore((s) => s.hydrate);
  const themeMode = useSettingsStore((s) => s.themeMode);
  const toggleThemeMode = useSettingsStore((s) => s.toggleThemeMode);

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
    try {
      const anchor = document.createElement('a');
      anchor.href = record.dataUrl;
      anchor.download = `gemini-chrome-${record.id}.gif`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showNotice(`已开始下载 gemini-chrome-${record.id}.gif`);
    } catch {
      showNotice('触发下载失败，请右键动图另存为');
    }
  };

  const handleDeleteOne = async (id: string) => {
    const next = records.filter((r) => r.id !== id);
    await writeGifExports(next);
    setRecords(next);
    setSelectedId((prev) => (prev === id ? (next[0]?.id ?? '') : prev));
    showNotice('已删除该条导出记录');
  };

  const handleClearAll = async () => {
    await writeGifExports([]);
    setRecords([]);
    setSelectedId('');
    showNotice('已清空全部 GIF 导出记录');
  };

  return (
    <div
      className="min-h-full w-full px-4 py-6"
      style={{
        backgroundColor: 'var(--m3-surface-low)',
        color: 'var(--m3-text)'
      }}
    >
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4">
        <header
          className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
          style={{
            backgroundColor: 'var(--m3-bg)',
            boxShadow: 'var(--m3-shadow-shell)'
          }}
        >
          <div className="flex items-center gap-2.5">
            <GeminiLogo size={20} />
            <div>
              <h1 className="m-0 text-[15px] font-semibold text-[var(--m3-text)]">
                操作回放 GIF 查看器
              </h1>
              <p className="m-0 text-[11px] text-[var(--m3-text-2)]">
                预览并下载智能体操作过程录制生成的动画文件
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {records.length > 0 ? (
              <button
                type="button"
                onClick={() => void handleClearAll()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium"
                style={{
                  backgroundColor: 'var(--m3-err-bg)',
                  color: 'var(--m3-err)'
                }}
              >
                <Trash2 size={13} />
                <span>清空全部</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={toggleThemeMode}
              aria-label="切换浅色或夜间主题"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0"
              style={{
                backgroundColor: 'var(--m3-surface)',
                color: 'var(--m3-text-2)'
              }}
            >
              {themeMode === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </header>

        {loading ? (
          <div
            className="flex h-64 items-center justify-center rounded-2xl text-[12.5px] text-[var(--m3-text-2)]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            正在读取本地 GIF 导出记录...
          </div>
        ) : activeRecord ? (
          <div
            className="flex flex-col gap-4 rounded-2xl p-4"
            style={{
              backgroundColor: 'var(--m3-bg)',
              boxShadow: 'var(--m3-shadow-shell)'
            }}
          >
            <div
              className="flex min-h-[260px] items-center justify-center overflow-hidden rounded-xl p-3"
              style={{ backgroundColor: 'var(--m3-surface)' }}
            >
              <img
                src={activeRecord.dataUrl}
                alt={`操作回放 ${activeRecord.id}`}
                className="max-h-[460px] max-w-full rounded-lg object-contain"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <Film size={12} className="text-[var(--m3-primary)]" />
                  {activeRecord.width} × {activeRecord.height}
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <Layers size={12} />
                  {activeRecord.frameCount} 帧
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <Clock size={12} />
                  {formatDuration(activeRecord.durationMs)}
                </span>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-mono"
                  style={{
                    backgroundColor: 'var(--m3-surface)',
                    color: 'var(--m3-text-2)'
                  }}
                >
                  <HardDrive size={12} />
                  {formatBytes(activeRecord.byteSize)}
                </span>
                <span className="text-[11px] text-[var(--m3-text-3)]">
                  生成于 {formatDateTime(activeRecord.createdAt)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDeleteOne(activeRecord.id)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[11.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-surface-high)',
                    color: 'var(--m3-text)'
                  }}
                >
                  <Trash2 size={13} />
                  <span>删除</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(activeRecord)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-4 text-[11.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--m3-primary)',
                    color: 'var(--m3-on-primary)'
                  }}
                >
                  <Download size={13} />
                  <span>下载 GIF</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="flex flex-col items-center justify-center gap-2 rounded-2xl px-6 py-14 text-center"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <Film size={28} className="text-[var(--m3-text-3)]" />
            <div className="text-[13px] font-medium text-[var(--m3-text)]">
              暂无已导出的操作回放 GIF
            </div>
            <div className="max-w-[380px] text-[11.5px] leading-relaxed text-[var(--m3-text-2)]">
              在侧边栏中完成网页操作后，可通过斜杠菜单中的「导出操作 GIF」将操作过程编码并保存至此。
            </div>
          </div>
        )}

        {records.length > 0 ? (
          <section
            className="flex flex-col gap-2.5 rounded-2xl p-4"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <div className="text-[12.5px] font-semibold text-[var(--m3-text)]">
              最近导出记录（{records.length}）
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {records.map((item) => {
                const isSelected = activeRecord?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className="flex cursor-pointer flex-col gap-1 rounded-xl border-0 p-3 text-left transition-colors"
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--m3-primary-container)'
                        : 'var(--m3-surface)',
                      color: isSelected
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text)'
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11.5px] font-semibold">
                      <span className="truncate font-mono">
                        {item.width}×{item.height} · {item.frameCount} 帧
                      </span>
                      <span className="shrink-0 text-[10.5px] opacity-80">
                        {formatBytes(item.byteSize)}
                      </span>
                    </div>
                    <div className="truncate text-[10.5px] opacity-75">
                      {formatDateTime(item.createdAt)}
                    </div>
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
