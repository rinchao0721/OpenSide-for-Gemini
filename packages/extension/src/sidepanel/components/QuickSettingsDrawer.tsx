import { X } from 'lucide-react';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useT } from '../../i18n';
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
  const { t } = useT();
  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);
  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const createProfile = useSettingsStore((s) => s.createProfile);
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
    label: `${m.modelId} · ${m.providerName} · ${
      m.supportsVision
        ? t('sidepanel.composer.visionSupported')
        : t('sidepanel.composer.textOnly')
    }`
  }));

  return (
    <>
      <div
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 top-[52px] z-30 transition-opacity duration-200"
        style={{
          backgroundColor: 'var(--m3-scrim)',
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none'
        }}
      />

      <aside
        aria-label={t('sidepanel.quickSettings.ariaLabel')}
        className="fixed bottom-0 right-0 top-[52px] z-35 flex w-[88%] max-w-[310px] flex-col rounded-tl-[16px] transition-transform duration-200"
        style={{
          backgroundColor: 'var(--m3-bg)',
          boxShadow: 'var(--m3-shadow-pop)',
          transform: open ? 'translateX(0)' : 'translateX(102%)'
        }}
      >
        <div className="flex shrink-0 items-center justify-between px-3.5 py-2.5">
          <span className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('sidepanel.quickSettings.title')}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('sidepanel.quickSettings.closeAria')}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[var(--m3-text-2)] hover:bg-[var(--m3-surface-high)]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-3 pb-3">
          <div
            className="flex flex-col gap-2 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
                {t('sidepanel.quickSettings.currentProfile')}
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    createProfile();
                    showToast(t('sidepanel.quickSettings.toastCreated'));
                  }}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[11.5px] font-semibold text-[var(--m3-primary)]"
                >
                  {t('sidepanel.quickSettings.newProfile')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cloneActiveProfile();
                    showToast(t('sidepanel.quickSettings.toastCloned'));
                  }}
                  className="cursor-pointer border-0 bg-transparent p-0 text-[11.5px] font-semibold text-[var(--m3-primary)]"
                >
                  {t('sidepanel.quickSettings.cloneProfile')}
                </button>
              </div>
            </div>
            <M3Select
              ariaLabel={t('sidepanel.quickSettings.selectProfileAria')}
              value={activeProfile.id}
              onValueChange={(id) => {
                setActiveProfile(id);
                const next = profiles.find((p) => p.id === id);
                if (next) {
                  showToast(
                    t('sidepanel.quickSettings.toastSwitched', { name: next.name })
                  );
                }
              }}
              options={profiles.map((p) => ({ value: p.id, label: p.name }))}
            />
          </div>

          <div
            className="flex flex-col gap-2 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <span className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
              {t('sidepanel.quickSettings.currentModel')}
            </span>
            <M3Select
              ariaLabel={t('sidepanel.quickSettings.selectModelAria')}
              value={modelRefToKey(activeProfile.roles.navigator)}
              onValueChange={(val) =>
                updateActiveProfileRole('navigator', keyToModelRef(val))
              }
              options={modelOptions}
              placeholder={t('sidepanel.quickSettings.modelPlaceholder')}
            />

            {useSeparate ? (
              <>
                <span className="mt-1 text-[11.5px] font-semibold text-[var(--m3-text-2)]">
                  {t('sidepanel.quickSettings.fastModel')}
                </span>
                <M3Select
                  ariaLabel={t('sidepanel.quickSettings.selectFastModelAria')}
                  value={modelRefToKey(activeProfile.roles.smallFast)}
                  onValueChange={(val) =>
                    updateActiveProfileRole('smallFast', keyToModelRef(val))
                  }
                  options={modelOptions}
                  placeholder={t('sidepanel.quickSettings.modelPlaceholder')}
                />
              </>
            ) : null}
          </div>

          <div
            className="flex flex-col gap-2.5 rounded-[16px] p-3"
            style={{ backgroundColor: 'var(--m3-surface-low)' }}
          >
            <span className="text-[11.5px] font-semibold text-[var(--m3-text-2)]">
              {t('sidepanel.quickSettings.autoApproveTitle')}
            </span>

            <div className="flex items-center justify-between text-[12.5px] text-[var(--m3-text)]">
              <span>{t('sidepanel.quickSettings.allowReadPage')}</span>
              <M3Switch
                ariaLabel={t('sidepanel.quickSettings.allowReadPage')}
                checked={activeProfile.autoApprove.readPage}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('readPage', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[12.5px] text-[var(--m3-text)]">
              <span>{t('sidepanel.quickSettings.allowClickAndInput')}</span>
              <M3Switch
                ariaLabel={t('sidepanel.quickSettings.allowClickAndInput')}
                checked={activeProfile.autoApprove.clickAndInput}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('clickAndInput', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[12.5px] text-[var(--m3-text)]">
              <span>{t('sidepanel.quickSettings.allowFormSubmit')}</span>
              <M3Switch
                ariaLabel={t('sidepanel.quickSettings.allowFormSubmit')}
                checked={activeProfile.autoApprove.formSubmit}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('formSubmit', v)
                }
              />
            </div>

            <div className="flex items-center justify-between text-[12.5px] text-[var(--m3-text)]">
              <span>{t('sidepanel.quickSettings.allowExecuteJs')}</span>
              <M3Switch
                ariaLabel={t('sidepanel.quickSettings.allowExecuteJs')}
                checked={activeProfile.autoApprove.executeJs}
                onCheckedChange={(v) =>
                  updateActiveProfileAutoApprove('executeJs', v)
                }
              />
            </div>
          </div>
        </div>

        <div className="shrink-0 p-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              openExtensionOptionsPage();
            }}
            className="flex h-9 w-full cursor-pointer items-center justify-center rounded-full border-0 text-[12.5px] font-medium transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--m3-primary-container)',
              color: 'var(--m3-on-primary-container)'
            }}
          >
            {t('sidepanel.quickSettings.openFullSettings')}
          </button>
        </div>
      </aside>
    </>
  );
}
