import { useEffect, useState } from 'react';
import { ChevronDown, Copy, Plus, Trash2 } from 'lucide-react';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useT } from '../../i18n';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  useSettingsStore
} from '../../stores/settingsStore';

export function RoutingTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const { t } = useT();
  const providers = useSettingsStore((s) => s.providers);
  const profiles = useSettingsStore((s) => s.profiles);
  const activeProfileId = useSettingsStore((s) => s.activeProfileId);

  const setActiveProfile = useSettingsStore((s) => s.setActiveProfile);
  const createProfile = useSettingsStore((s) => s.createProfile);
  const cloneActiveProfile = useSettingsStore((s) => s.cloneActiveProfile);
  const deleteProfile = useSettingsStore((s) => s.deleteProfile);
  const updateActiveProfile = useSettingsStore((s) => s.updateActiveProfile);
  const setActiveProfilePermissionMode = useSettingsStore(
    (s) => s.setActiveProfilePermissionMode
  );
  const setUseSeparateRoleModels = useSettingsStore(
    (s) => s.setUseSeparateRoleModels
  );
  const updateActiveProfileRole = useSettingsStore((s) => s.updateActiveProfileRole);
  const setNavigatorThinkingLevel = useSettingsStore(
    (s) => s.setNavigatorThinkingLevel
  );
  const setPlannerThinkingLevel = useSettingsStore(
    (s) => s.setPlannerThinkingLevel
  );
  const updateActiveProfileAutoApprove = useSettingsStore(
    (s) => s.updateActiveProfileAutoApprove
  );

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const useSeparate = Boolean(activeProfile.roles.useSeparateRoleModels);
  const [advancedOpen, setAdvancedOpen] = useState(useSeparate);

  useEffect(() => {
    setAdvancedOpen(useSeparate);
  }, [activeProfile.id, useSeparate]);

  const modelOptions = getEnabledModelOptions(providers).map((m) => ({
    value: m.key,
    label: `${m.modelId} · ${m.providerName} · ${
      m.supportsVision
        ? t('options.routing.modelOption.visionTag')
        : t('options.routing.modelOption.textOnlyTag')
    }`
  }));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
      {/* 方案管理 */}
      <section
        className="flex flex-col gap-3 rounded-[16px] p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('options.routing.profiles.sectionTitle')}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                createProfile();
                onNotify(t('options.routing.notify.created'));
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--m3-primary-container)',
                color: 'var(--m3-on-primary-container)'
              }}
            >
              <Plus size={14} />
              <span>{t('options.routing.profiles.newBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                cloneActiveProfile();
                onNotify(t('options.routing.notify.cloned'));
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--m3-surface-high)',
                color: 'var(--m3-text)'
              }}
            >
              <Copy size={13} />
              <span>{t('options.routing.profiles.cloneBtn')}</span>
            </button>
            <button
              type="button"
              disabled={profiles.length <= 1}
              onClick={() => {
                deleteProfile(activeProfile.id);
                onNotify(t('options.routing.notify.deleted'));
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border-0 px-3.5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
              style={{
                backgroundColor: 'var(--m3-err-bg)',
                color: 'var(--m3-err)'
              }}
            >
              <Trash2 size={13} />
              <span>{t('options.routing.profiles.deleteBtn')}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {profiles.map((p) => {
            const isActive = p.id === activeProfile.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveProfile(p.id)}
                className="inline-flex h-8 cursor-pointer items-center rounded-full border-0 px-3.5 text-[12px] font-medium transition-colors"
                style={{
                  backgroundColor: isActive
                    ? 'var(--m3-primary)'
                    : 'var(--m3-surface-high)',
                  color: isActive ? 'var(--m3-on-primary)' : 'var(--m3-text)'
                }}
              >
                {p.name}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.profiles.nameLabel')}
            </label>
            <input
              type="text"
              value={activeProfile.name}
              onChange={(e) => updateActiveProfile({ name: e.target.value })}
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.profiles.descriptionLabel')}
            </label>
            <input
              type="text"
              value={activeProfile.description ?? ''}
              onChange={(e) =>
                updateActiveProfile({ description: e.target.value })
              }
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
        </div>
      </section>

      {/* 默认模型 */}
      <section
        className="flex flex-col gap-3 rounded-[16px] p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('options.routing.defaultModel.sectionTitle')}
          </div>
          <div className="flex items-center gap-2 text-[12px] text-[var(--m3-text-2)]">
            <span>{t('options.routing.defaultModel.thinkingLabel')}</span>
            <div
              role="group"
              aria-label={t('options.routing.defaultModel.thinkingAria')}
              className="inline-flex gap-0.5 rounded-full p-0.5"
              style={{ backgroundColor: 'var(--m3-surface-high)' }}
            >
              {(['off', 'low', 'medium', 'high'] as const).map((level) => {
                const currentLevel =
                  activeProfile.roles.navigatorThinking ?? 'medium';
                const isActive = currentLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setNavigatorThinkingLevel(level)}
                    className="cursor-pointer rounded-full border-0 px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                    style={{
                      backgroundColor: isActive
                        ? 'var(--m3-primary-container)'
                        : 'transparent',
                      color: isActive
                        ? 'var(--m3-on-primary-container)'
                        : 'var(--m3-text-2)'
                    }}
                  >
                    {t(`options.routing.defaultModel.thinkingLevels.${level}`)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.routing.defaultModel.currentModelLabel')}
          </label>
          <M3Select
            ariaLabel={t('options.routing.defaultModel.currentModelAria')}
            value={modelRefToKey(activeProfile.roles.navigator)}
            onValueChange={(val) =>
              updateActiveProfileRole('navigator', keyToModelRef(val))
            }
            options={modelOptions}
            placeholder={t('options.routing.defaultModel.noModelsPlaceholder')}
          />
        </div>
      </section>

      {/* 高级：分角色路由（默认关闭、折叠显示） */}
      <section
        className="flex flex-col gap-3 rounded-[16px] p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left"
          >
            <ChevronDown
              size={16}
              className="shrink-0 text-[var(--m3-text-2)] transition-transform duration-200"
              style={{
                transform: advancedOpen ? 'rotate(180deg)' : 'rotate(0deg)'
              }}
            />
            <span className="text-[14px] font-semibold text-[var(--m3-text)]">
              {t('options.routing.advanced.sectionTitle')}
            </span>
            {!useSeparate ? (
              <span className="truncate text-[11.5px] text-[var(--m3-text-3)]">
                {t('options.routing.advanced.followCurrentHint')}
              </span>
            ) : null}
          </button>

          <M3Switch
            ariaLabel={t('options.routing.advanced.toggleAria')}
            checked={useSeparate}
            onCheckedChange={(enabled) => {
              setUseSeparateRoleModels(enabled);
              if (enabled) setAdvancedOpen(true);
            }}
          />
        </div>

        {advancedOpen ? (
          <div className="flex flex-col gap-3 pt-1">
            <div>
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.advanced.plannerLabel')}
              </label>
              <M3Select
                ariaLabel={t('options.routing.advanced.plannerAria')}
                disabled={!useSeparate}
                value={modelRefToKey(activeProfile.roles.planner)}
                onValueChange={(val) =>
                  updateActiveProfileRole('planner', keyToModelRef(val))
                }
                options={modelOptions}
                placeholder={t('options.routing.defaultModel.noModelsPlaceholder')}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.advanced.plannerThinkingLabel')}
              </span>
              <div
                role="group"
                aria-label={t('options.routing.advanced.plannerThinkingAria')}
                className="inline-flex gap-0.5 rounded-full p-0.5"
                style={{ backgroundColor: 'var(--m3-surface-high)' }}
              >
                {(['off', 'low', 'medium', 'high'] as const).map((level) => {
                  const currentPlannerLevel =
                    activeProfile.roles.plannerThinkingLevel ??
                    (activeProfile.roles.plannerThinking ? 'medium' : 'off');
                  const isActive = currentPlannerLevel === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      disabled={!useSeparate}
                      aria-pressed={isActive}
                      onClick={() => setPlannerThinkingLevel(level)}
                      className="cursor-pointer rounded-full border-0 px-2.5 py-1 text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                      style={{
                        backgroundColor: isActive
                          ? 'var(--m3-primary-container)'
                          : 'transparent',
                        color: isActive
                          ? 'var(--m3-on-primary-container)'
                          : 'var(--m3-text-2)'
                      }}
                    >
                      {t(`options.routing.defaultModel.thinkingLevels.${level}`)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.advanced.smallFastLabel')}
              </label>
              <M3Select
                ariaLabel={t('options.routing.advanced.smallFastAria')}
                disabled={!useSeparate}
                value={modelRefToKey(activeProfile.roles.smallFast)}
                onValueChange={(val) =>
                  updateActiveProfileRole('smallFast', keyToModelRef(val))
                }
                options={modelOptions}
                placeholder={t('options.routing.defaultModel.noModelsPlaceholder')}
              />
            </div>
          </div>
        ) : null}
      </section>

      {/* 自动化审批与执行参数 */}
      <section
        className="flex flex-col gap-3 rounded-[16px] p-4"
        style={{ backgroundColor: 'var(--m3-surface-low)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[14px] font-semibold text-[var(--m3-text)]">
            {t('options.routing.automation.sectionTitle')}
          </div>

          <div
            className="inline-flex gap-0.5 rounded-full p-0.5"
            style={{ backgroundColor: 'var(--m3-surface-high)' }}
          >
            <button
              type="button"
              onClick={() => setActiveProfilePermissionMode('ask')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'ask'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  activeProfile.permissionMode === 'ask'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              {t('options.routing.automation.modeAsk')}
            </button>
            <button
              type="button"
              onClick={() => setActiveProfilePermissionMode('auto')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  activeProfile.permissionMode === 'auto'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              {t('options.routing.automation.modeAuto')}
            </button>
            <button
              type="button"
              onClick={() => setActiveProfilePermissionMode('full')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  activeProfile.permissionMode === 'full'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  activeProfile.permissionMode === 'full'
                    ? 'var(--m3-warn)'
                    : 'var(--m3-text-2)'
              }}
            >
              {t('options.routing.automation.modeFull')}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2.5 text-[12.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>{t('options.routing.automation.readPage')}</span>
            <M3Switch
              ariaLabel={t('options.routing.automation.readPageAria')}
              checked={activeProfile.autoApprove.readPage}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('readPage', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2.5 text-[12.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>{t('options.routing.automation.clickAndInput')}</span>
            <M3Switch
              ariaLabel={t('options.routing.automation.clickAndInputAria')}
              checked={activeProfile.autoApprove.clickAndInput}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('clickAndInput', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2.5 text-[12.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>{t('options.routing.automation.formSubmit')}</span>
            <M3Switch
              ariaLabel={t('options.routing.automation.formSubmitAria')}
              checked={activeProfile.autoApprove.formSubmit}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('formSubmit', v)
              }
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[10px] px-3 py-2.5 text-[12.5px]"
            style={{ backgroundColor: 'var(--m3-bg)' }}
          >
            <span>{t('options.routing.automation.executeJs')}</span>
            <M3Switch
              ariaLabel={t('options.routing.automation.executeJsAria')}
              checked={activeProfile.autoApprove.executeJs}
              onCheckedChange={(v) =>
                updateActiveProfileAutoApprove('executeJs', v)
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.automation.temperatureLabel', {
                value: activeProfile.temperature
              })}
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={activeProfile.temperature}
              onChange={(e) =>
                updateActiveProfile({ temperature: Number(e.target.value) })
              }
              className="w-full accent-[var(--m3-primary)]"
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.automation.limitMaxStepsLabel')}
              </label>
              <M3Switch
                ariaLabel={t('options.routing.automation.limitMaxStepsAria')}
                checked={activeProfile.maxSteps > 0}
                onCheckedChange={(checked) =>
                  updateActiveProfile({ maxSteps: checked ? 50 : 0 })
                }
              />
            </div>
            {activeProfile.maxSteps > 0 ? (
              <input
                type="number"
                min={5}
                max={200}
                value={activeProfile.maxSteps}
                onChange={(e) =>
                  updateActiveProfile({
                    maxSteps: Math.max(5, Math.min(200, Number(e.target.value) || 50))
                  })
                }
                className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
                style={{
                  backgroundColor: 'var(--m3-bg)',
                  color: 'var(--m3-text)'
                }}
              />
            ) : null}
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.automation.maxRetriesLabel')}
            </label>
            <input
              type="number"
              min={0}
              max={5}
              value={activeProfile.maxRetries}
              onChange={(e) =>
                updateActiveProfile({
                  maxRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0))
                })
              }
              className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
              style={{
                backgroundColor: 'var(--m3-bg)',
                color: 'var(--m3-text)'
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
