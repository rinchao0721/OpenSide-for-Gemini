import type { ModelDescriptor } from '@gemini-chrome/shared';
import { inferModelCapabilities } from '../../llm/providers/shared';
import type { CustomProviderProtocol } from './settingsTypes';

export function buildUniqueId(prefix: string, existingIds: string[]): string {
  const existing = new Set(existingIds);
  if (!existing.has(prefix)) return prefix;
  let idx = 2;
  while (existing.has(`${prefix}-${idx}`)) {
    idx += 1;
  }
  return `${prefix}-${idx}`;
}

export function buildUniqueName(baseName: string, existingNames: string[]): string {
  const existing = new Set(existingNames);
  if (!existing.has(baseName)) return baseName;
  let idx = 2;
  while (existing.has(`${baseName} #${idx}`)) {
    idx += 1;
  }
  return `${baseName} #${idx}`;
}

export function buildInitialModelsForCustom(
  protocol: CustomProviderProtocol,
  initialModelId?: string
): ModelDescriptor[] {
  const cleanId = initialModelId?.trim();
  if (cleanId) {
    const caps = inferModelCapabilities(cleanId);
    return [
      {
        id: cleanId,
        label: cleanId,
        enabled: true,
        capabilities: caps.length > 0 ? caps : ['tools']
      }
    ];
  }

  if (protocol === 'gemini-api') {
    return [
      {
        id: 'gemini-3.5-flash',
        label: 'gemini-3.5-flash',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools']
      }
    ];
  }

  if (protocol === 'anthropic-compat') {
    return [
      {
        id: 'claude-sonnet-4-20250514',
        label: 'claude-sonnet-4-20250514',
        enabled: true,
        capabilities: ['vision', 'thinking', 'tools']
      }
    ];
  }

  return [
    {
      id: 'gpt-4o',
      label: 'gpt-4o',
      enabled: true,
      capabilities: ['vision', 'tools']
    }
  ];
}
