import type { ModelCapability, ProviderConfig, ProviderPreset } from '@gemini-chrome/shared';
import type { TFunction } from '../../../i18n';
import type { CustomProviderProtocol } from '../../../stores/settingsStore';

export function getCapabilityLabel(t: TFunction, cap: ModelCapability): string {
  switch (cap) {
    case 'vision':
      return t('options.models.capabilities.vision');
    case 'thinking':
      return t('options.models.capabilities.thinking');
    case 'tools':
      return t('options.models.capabilities.tools');
  }
}

export function getProtocolLabel(t: TFunction, protocol: ProviderConfig['protocol']): string {
  if (
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true &&
    protocol === 'gemini-web-experimental'
  ) {
    return t('options.models.protocols.webSession');
  }
  switch (protocol) {
    case 'gemini-api':
      return t('options.models.protocols.geminiApi');
    case 'vertex-ai':
      return t('options.models.protocols.vertexAi');
    case 'openai-compat':
      return t('options.models.protocols.openaiCompat');
    case 'anthropic-compat':
      return t('options.models.protocols.anthropicCompat');
    case 'gemini-cli':
      return t('options.models.protocols.geminiCli');
    case 'gemini-web-experimental':
      return t('options.models.protocols.custom');
  }
}

export const CUSTOM_PROTOCOL_DEFAULTS: Record<
  CustomProviderProtocol,
  {
    baseUrl: string;
    modelPlaceholderKey:
      | 'options.models.placeholders.openaiModel'
      | 'options.models.placeholders.geminiModel'
      | 'options.models.placeholders.anthropicModel';
    keyPlaceholder: string;
  }
> = {
  'openai-compat': {
    baseUrl: 'https://api.openai.com/v1',
    modelPlaceholderKey: 'options.models.placeholders.openaiModel',
    keyPlaceholder: 'sk-...'
  },
  'gemini-api': {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelPlaceholderKey: 'options.models.placeholders.geminiModel',
    keyPlaceholder: 'AIza...'
  },
  'anthropic-compat': {
    baseUrl: 'https://api.anthropic.com/v1',
    modelPlaceholderKey: 'options.models.placeholders.anthropicModel',
    keyPlaceholder: 'sk-ant-...'
  }
};

export const PROTOCOL_DEFAULT_BASE_SET = new Set(
  Object.values(CUSTOM_PROTOCOL_DEFAULTS).map((item) =>
    item.baseUrl.replace(/\/+$/, '')
  )
);

export const PRESET_GROUPS: Array<{
  key: ProviderPreset['group'];
  titleKey:
    | 'options.models.presetGroups.china'
    | 'options.models.presetGroups.global'
    | 'options.models.presetGroups.local';
}> = [
  { key: 'china', titleKey: 'options.models.presetGroups.china' },
  { key: 'global', titleKey: 'options.models.presetGroups.global' },
  { key: 'local', titleKey: 'options.models.presetGroups.local' }
];

export function getProviderShort(prov: ProviderConfig): string {
  switch (prov.protocol) {
    case 'gemini-api':
      return 'G';
    case 'vertex-ai':
      return 'V';
    case 'openai-compat':
      return prov.isBuiltin ? 'O' : 'OA';
    case 'anthropic-compat':
      return 'A';
    case 'gemini-cli':
      return 'C';
    case 'gemini-web-experimental':
      return typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
        __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
        ? 'W'
        : 'G';
  }
}

export function getEndpointPreview(prov: ProviderConfig): string {
  const cleanBase = (prov.baseUrl ?? '').replace(/\/+$/, '');
  if (prov.protocol === 'gemini-api') {
    return `${cleanBase}/models/{model}:streamGenerateContent`;
  }
  if (prov.protocol === 'anthropic-compat') {
    return `${cleanBase}/messages`;
  }
  return `${cleanBase}/chat/completions`;
}

export function getHeaderSubtitle(prov: ProviderConfig, t: TFunction): string {
  if (prov.protocol === 'gemini-cli') {
    return prov.cliAccountHint || t('options.models.cli.defaultHint');
  }
  if (prov.protocol === 'vertex-ai') {
    return prov.baseUrl?.trim() || `${prov.gcpLocation ?? 'us-central1'}-aiplatform.googleapis.com`;
  }
  return prov.baseUrl?.trim() || getProtocolLabel(t, prov.protocol);
}
