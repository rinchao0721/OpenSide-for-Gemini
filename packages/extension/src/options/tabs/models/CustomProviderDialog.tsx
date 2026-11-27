import { M3Dialog } from '../../../components/M3Dialog';
import { M3Select } from '../../../components/M3Select';
import { M3Switch } from '../../../components/M3Switch';
import type { TFunction } from '../../../i18n';
import type { CustomProviderProtocol } from '../../../stores/settingsStore';
import { CUSTOM_PROTOCOL_DEFAULTS } from './modelUtils';

interface CustomProviderDialogProps {
  t: TFunction;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  protocol: CustomProviderProtocol;
  onProtocolChange: (protocol: CustomProviderProtocol) => void;
  name: string;
  onNameChange: (val: string) => void;
  baseUrl: string;
  onBaseUrlChange: (val: string) => void;
  apiKey: string;
  onApiKeyChange: (val: string) => void;
  allowEmptyKey: boolean;
  onAllowEmptyKeyChange: (val: boolean) => void;
  initialModel: string;
  onInitialModelChange: (val: string) => void;
  onSubmit: () => void;
}

export function CustomProviderDialog({
  t,
  open,
  onOpenChange,
  protocol,
  onProtocolChange,
  name,
  onNameChange,
  baseUrl,
  onBaseUrlChange,
  apiKey,
  onApiKeyChange,
  allowEmptyKey,
  onAllowEmptyKeyChange,
  initialModel,
  onInitialModelChange,
  onSubmit
}: CustomProviderDialogProps) {
  return (
    <M3Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('options.models.customDialog.title')}
      description={t('options.models.customDialog.description')}
    >
      <div className="flex flex-col gap-3">
        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.models.customDialog.protocolLabel')}
          </label>
          <M3Select
            ariaLabel={t('options.models.customDialog.protocolAria')}
            value={protocol}
            onValueChange={(val) =>
              onProtocolChange(val as CustomProviderProtocol)
            }
            options={[
              {
                value: 'openai-compat',
                label: t('options.models.protocols.openaiCompat')
              },
              {
                value: 'gemini-api',
                label: t('options.models.protocols.geminiApi')
              },
              {
                value: 'anthropic-compat',
                label: t('options.models.protocols.anthropicCompat')
              }
            ]}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.models.customDialog.nameLabel')}
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={t('options.models.placeholders.customDefaultName')}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.models.customDialog.baseUrlLabel')}
          </label>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => onBaseUrlChange(e.target.value)}
            placeholder={CUSTOM_PROTOCOL_DEFAULTS[protocol].baseUrl}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="text-[11.5px] font-medium text-[var(--m3-text-2)]">
              {t('options.models.customDialog.apiKeyLabel')}
            </label>
            {protocol !== 'gemini-api' ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-[var(--m3-text-2)]">
                <span>{t('options.models.customDialog.allowEmptyKeyLocal')}</span>
                <M3Switch
                  ariaLabel={t('options.models.customDialog.allowEmptyKeyLocal')}
                  checked={allowEmptyKey}
                  onCheckedChange={onAllowEmptyKeyChange}
                />
              </label>
            ) : null}
          </div>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => onApiKeyChange(e.target.value)}
            placeholder={
              protocol !== 'gemini-api' && allowEmptyKey
                ? t('options.models.placeholders.allowEmptyKey')
                : CUSTOM_PROTOCOL_DEFAULTS[protocol].keyPlaceholder
            }
            className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12.5px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[11.5px] font-medium text-[var(--m3-text-2)]">
            {t('options.models.customDialog.initialModelLabel')}
          </label>
          <input
            type="text"
            value={initialModel}
            onChange={(e) => onInitialModelChange(e.target.value)}
            placeholder={t(
              CUSTOM_PROTOCOL_DEFAULTS[protocol].modelPlaceholderKey
            )}
            className="h-9 w-full rounded-[10px] border border-transparent px-3 font-mono text-[12px] outline-none focus:border-[var(--m3-primary)]"
            style={{
              backgroundColor: 'var(--m3-surface)',
              color: 'var(--m3-text)'
            }}
          />
        </div>

        <div className="mt-1 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-surface-high)',
              color: 'var(--m3-text)'
            }}
          >
            {t('common.action.cancel')}
          </button>
          <button
            type="button"
            onClick={onSubmit}
            className="h-9 cursor-pointer rounded-full border-0 px-4 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--m3-primary)',
              color: 'var(--m3-on-primary)'
            }}
          >
            {t('options.models.customDialog.submit')}
          </button>
        </div>
      </div>
    </M3Dialog>
  );
}
