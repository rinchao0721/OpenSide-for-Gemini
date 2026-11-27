import { X } from 'lucide-react';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { openExtensionOptionsPage } from '../../lib/chrome';
import { useSessionStore } from '../../stores/sessionStore';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  useSettingsStore
} from '../../stores/settingsStore';

interface QuickSettingsDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function QuickSettingsDrawer({ open, onClose }: QuickSettingsDrawerProps) {
  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const cloneActiveProfile = useSettingsStore((s) => s.cloneActiveProfile);
  const updateActiveProfileRole = useSettingsStore((s) => s.updateActiveProfileRole);
  const updateActiveProfileAutoApprove = useSettingsStore(
    (s) => s.updateActiveProfileAutoApprove
  );
  const showToast = useSessionStore((s) => s.showToast);

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const useSeparate = Boolean(activeProfile.roles.useSeparateRoleModels);

  const modelOptions = getEnabledModelOptions(providers).map((m) => ({
    value: m.key,
    label: `${m.modelId} · ${m.providerName} · ${m.supportsVision ? '[支持读图]' : '[仅文本]'}`
  }));

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 top-[47px] z-30 transition-opacity duration-200"
        style={{
          backgroundColor: 'var(--m3-scrim)',
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none'
        }}
      />

      <aside
        aria-label="快捷配置抽屉"
        className="fixed bottom-0 right-0 top-[47px] z-35 flex w-[88%] max-w-[310px] flex-col transition-transform duration-200"
        style={{
          backgroundColor: 'var(--m3-bg)',
          borderLeft: '1px solid var(--m3-outline)',
          boxShadow: 'var(--m3-shadow-pop)',
          transform: open ? 'translateX(0)' : 'translateX(102%)'
        }}
      >
        <div
          className="flex shrink-0 items-center justify-between px-3 py-2.5"
          style={{ borderBottom: '1px solid var(--m3-outline)' }}
        >
          <span className="text-[12.5px] font-semibold text-[var(--m3-text)]">
            快捷设置
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                当前方案
              </span>
              <button
                type="button"
                onClick={() => {
                  cloneActiveProfile();
                  showToast('已复制当前方案并切换');
                }}
                className="cursor-pointer border-0 bg-transparent p-0 text-[10.5px] font-semibold text-[var(--m3-primary)]"
              >
                复制为新方案
              </button>
            </div>
            <M3Select
              ariaLabel="选择当前方案"
              value={activeProfile.id}
              onValueChange={(id) => {
                setActiveProfile(id);
                const next = profiles.find((p) => p.id === id);
                if (next) showToast(`已切换方案：${next.name}`);
              }}
              options={profiles.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>

          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <span className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              当前模型
            </span>
            <M3Select
              ariaLabel="选择当前模型"
              value={modelRefToKey(activeProfile.roles.navigator)}
              onValueChange={(val) =>
                updateActiveProfileRole('navigator', keyToModelRef(val))
              }
              options={modelOptions}
              placeholder="请先在设置中启用模型"
            />

            {useSeparate ? (
              <>
                <span className="mt-1 text-[10.5px] font-semibold text-[var(--m3-text-2)]">
                  快速定位模型
                </span>
                <M3Select
                  ariaLabel="选择快速定位模型"
                  value={modelRefToKey(activeProfile.roles.smallFast)}
                  onValueChange={(val) =>
                    updateActiveProfileRole('smallFast', keyToModelRef(val))
                  }
                  options={modelOptions}
                  placeholder="请先在设置中启用模型"
                />
              </>
            ) : null}
          </div>

          <div
            className="flex flex-col gap-2 rounded-xl p-2.5"
            style={{ backgroundColor: 'var(--m3-surface)' }}
          >
            <span className="text-[10.5px] font-semibold text-[var(--m3-text-2)]">
              细粒度自动放行权限
            </span>

            <div className="flex items-center justify-between text-[11px] text-[var(--m3-text)]">
              <span>允许读取页面</span>
              <M3Switch
                ariaLabel="允许读取页面"
                checked={activeProfile.autoApprove.readPage}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('readPage', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--m3-text)]">
              <span>允许点击与输入</span>
              <M3Switch
                ariaLabel="允许点击与输入"
                checked={activeProfile.autoApprove.clickAndInput}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('clickAndInput', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--m3-text)]">
              <span>允许表单提交</span>
              <M3Switch
                ariaLabel="允许表单提交"
                checked={activeProfile.autoApprove.formSubmit}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('formSubmit', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-[var(--m3-text)]">
              <span>允许执行脚本</span>
              <M3Switch
                ariaLabel="允许执行脚本"
                checked={activeProfile.autoApprove.executeJs}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('executeJs', v)
                }
              />
            </div>
          </div>
        </div>

        <div
          className="shrink-0 p-3"
          style={{ borderTop: '1px solid var(--m3-outline)' }}
        >
          <button
            type="button"
            onClick={() => {
              onClose();
              openExtensionOptionsPage();
            }}
            className="flex h-8 w-full cursor-pointer items-center justify-center rounded-full border-0 text-[11.5px] font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            打开完整配置中心 →
          </button>
        </div>
      </aside>
    </>
  );
}
