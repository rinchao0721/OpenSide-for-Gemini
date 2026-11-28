import { useEffect, useState } from 'react';
import { getActiveReasoningLevel } from '@gemini-chrome/shared';
import { ChevronDown } from 'lucide-react';
import { M3Select } from '../../components/M3Select';
import { M3Switch } from '../../components/M3Switch';
import { useT } from '../../i18n';
import {
  getEnabledModelOptions,
  keyToModelRef,
  modelRefToKey,
  useSettingsStore
} from '../../stores/settingsStore';

export function RoutingTab({ onNotify: _onNotify }: { onNotify: (msg: string) => void }) {
  const { t } = useT();
  const providers = useSettingsStore((s) => s.providers);
  const agentConfig = useSettingsStore((s) => s.agentConfig);

  const updateAgentConfig = useSettingsStore((s) => s.updateAgentConfig);
  const setAgentPermissionMode = useSettingsStore(
    (s) => s.setAgentPermissionMode
  );
  const setUseSeparateRoleModels = useSettingsStore(
    (s) => s.setUseSeparateRoleModels
  );
  const updateAgentRole = useSettingsStore((s) => s.updateAgentRole);
  const setModelReasoningLevel = useSettingsStore(
    (s) => s.setModelReasoningLevel
  );
  const updateAgentAutoApprove = useSettingsStore(
    (s) => s.updateAgentAutoApprove
  );

  const useSeparate = Boolean(agentConfig.roles.useSeparateRoleModels);
  const [advancedOpen, setAdvancedOpen] = useState(useSeparate);

  useEffect(() => {
    setAdvancedOpen(useSeparate);
  }, [useSeparate]);

  const enabledModels = getEnabledModelOptions(providers);
  const modelOptions = enabledModels.map((m) => ({
    value: m.key,
    label: `${m.modelId} · ${m.providerName}`
  }));

  const navKey = modelRefToKey(agentConfig.roles.navigator);
  const navModelOption = enabledModels.find((m) => m.key === navKey);
  const navLevels = navModelOption?.reasoningLevels ?? [];
  const activeNavLevel = getActiveReasoningLevel(
    navModelOption?.model,
    agentConfig,
    navKey
  );

  const plannerKey = modelRefToKey(agentConfig.roles.planner);
  const plannerModelOption = enabledModels.find((m) => m.key === plannerKey);
  const plannerLevels = plannerModelOption?.reasoningLevels ?? [];
  const activePlannerLevel = getActiveReasoningLevel(
    plannerModelOption?.model,
    agentConfig,
    plannerKey
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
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
            {navLevels.length > 0 ? (
              <div
                role="group"
                aria-label={t('options.routing.defaultModel.thinkingAria')}
                className="inline-flex flex-wrap gap-0.5 rounded-full p-0.5"
                style={{ backgroundColor: 'var(--m3-surface-high)' }}
              >
                {navLevels.map((level) => {
                  const isActive = activeNavLevel?.id === level.id;
                  return (
                    <button
                      key={level.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setModelReasoningLevel(navKey, level.id)}
                      className="cursor-pointer rounded-full border-0 px-2.5 py-1 font-mono text-[11.5px] font-medium transition-colors"
                      style={{
                        backgroundColor: isActive
                          ? 'var(--m3-primary-container)'
                          : 'transparent',
                        color: isActive
                          ? 'var(--m3-on-primary-container)'
                          : 'var(--m3-text-2)'
                      }}
                    >
                      {level.id}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="text-[11.5px] text-[var(--m3-text-3)]">
                {t('options.routing.defaultModel.thinkingUnsupported')}
              </span>
            )}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.routing.defaultModel.currentModelLabel')}
          </label>
          <M3Select
            ariaLabel={t('options.routing.defaultModel.currentModelAria')}
            value={modelRefToKey(agentConfig.roles.navigator)}
            onValueChange={(val) =>
              updateAgentRole('navigator', keyToModelRef(val))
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
                value={modelRefToKey(agentConfig.roles.planner)}
                onValueChange={(val) =>
                  updateAgentRole('planner', keyToModelRef(val))
                }
                options={modelOptions}
                placeholder={t('options.routing.defaultModel.noModelsPlaceholder')}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.advanced.plannerThinkingLabel')}
              </span>
              {plannerLevels.length > 0 ? (
                <div
                  role="group"
                  aria-label={t('options.routing.advanced.plannerThinkingAria')}
                  className="inline-flex flex-wrap gap-0.5 rounded-full p-0.5"
                  style={{ backgroundColor: 'var(--m3-surface-high)' }}
                >
                  {plannerLevels.map((level) => {
                    const isActive = activePlannerLevel?.id === level.id;
                    return (
                      <button
                        key={level.id}
                        type="button"
                        disabled={!useSeparate}
                        aria-pressed={isActive}
                        onClick={() => setModelReasoningLevel(plannerKey, level.id)}
                        className="cursor-pointer rounded-full border-0 px-2.5 py-1 font-mono text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                        style={{
                          backgroundColor: isActive
                            ? 'var(--m3-primary-container)'
                            : 'transparent',
                          color: isActive
                            ? 'var(--m3-on-primary-container)'
                            : 'var(--m3-text-2)'
                        }}
                      >
                        {level.id}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <span className="text-[11.5px] text-[var(--m3-text-3)]">
                  {t('options.routing.defaultModel.thinkingUnsupported')}
                </span>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
                {t('options.routing.advanced.smallFastLabel')}
              </label>
              <M3Select
                ariaLabel={t('options.routing.advanced.smallFastAria')}
                disabled={!useSeparate}
                value={modelRefToKey(agentConfig.roles.smallFast)}
                onValueChange={(val) =>
                  updateAgentRole('smallFast', keyToModelRef(val))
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
              onClick={() => setAgentPermissionMode('ask')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  agentConfig.permissionMode === 'ask'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  agentConfig.permissionMode === 'ask'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              {t('options.routing.automation.modeAsk')}
            </button>
            <button
              type="button"
              onClick={() => setAgentPermissionMode('auto')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  agentConfig.permissionMode === 'auto'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  agentConfig.permissionMode === 'auto'
                    ? 'var(--m3-primary)'
                    : 'var(--m3-text-2)'
              }}
            >
              {t('options.routing.automation.modeAuto')}
            </button>
            <button
              type="button"
              onClick={() => setAgentPermissionMode('full')}
              className="cursor-pointer rounded-full border-0 px-3 py-1 text-[11.5px] font-medium"
              style={{
                backgroundColor:
                  agentConfig.permissionMode === 'full'
                    ? 'var(--m3-bg)'
                    : 'transparent',
                color:
                  agentConfig.permissionMode === 'full'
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
              checked={agentConfig.autoApprove.readPage}
              onCheckedChange={(v) =>
                updateAgentAutoApprove('readPage', v)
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
              checked={agentConfig.autoApprove.clickAndInput}
              onCheckedChange={(v) =>
                updateAgentAutoApprove('clickAndInput', v)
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
              checked={agentConfig.autoApprove.formSubmit}
              onCheckedChange={(v) =>
                updateAgentAutoApprove('formSubmit', v)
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
              checked={agentConfig.autoApprove.executeJs}
              onCheckedChange={(v) =>
                updateAgentAutoApprove('executeJs', v)
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.automation.temperatureLabel', {
                value: agentConfig.temperature
              })}
            </label>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={agentConfig.temperature}
              onChange={(e) =>
                updateAgentConfig({ temperature: Number(e.target.value) })
              }
              className="w-full accent-[var(--m3-primary)]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.automation.limitMaxStepsLabel')}
            </label>
            <div
              className="flex h-9 items-center gap-2 rounded-[10px] border border-transparent pl-3 pr-2 focus-within:border-[var(--m3-primary)]"
              style={{ backgroundColor: 'var(--m3-bg)', color: 'var(--m3-text)' }}
            >
              {agentConfig.maxSteps > 0 ? (
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={agentConfig.maxSteps}
                  aria-label={t('options.routing.automation.limitMaxStepsLabel')}
                  onChange={(e) =>
                    updateAgentConfig({
                      maxSteps: Math.max(5, Math.min(200, Number(e.target.value) || 50))
                    })
                  }
                  className="h-full min-w-0 flex-1 border-0 bg-transparent text-[12.5px] outline-none"
                  style={{ color: 'var(--m3-text)' }}
                />
              ) : (
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--m3-text-3)]">
                  {t('options.routing.automation.maxStepsUnlimited')}
                </span>
              )}
              <M3Switch
                ariaLabel={t('options.routing.automation.limitMaxStepsAria')}
                checked={agentConfig.maxSteps > 0}
                onCheckedChange={(checked) =>
                  updateAgentConfig({ maxSteps: checked ? 50 : 0 })
                }
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.routing.automation.maxRetriesLabel')}
            </label>
            <input
              type="number"
              min={0}
              max={5}
              value={agentConfig.maxRetries}
              onChange={(e) =>
                updateAgentConfig({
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
