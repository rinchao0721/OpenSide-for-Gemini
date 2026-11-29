import type {
  SettingsCommitFn,
  SettingsGetFn,
  SettingsSetFn,
  SettingsStoreState
} from './settingsTypes';

export function createProfileAndBridgeActions(
  _set: SettingsSetFn,
  _get: SettingsGetFn,
  commit: SettingsCommitFn
): Pick<
  SettingsStoreState,
  | 'updateAgentConfig'
  | 'setAgentPermissionMode'
  | 'setUseSeparateRoleModels'
  | 'updateAgentRole'
  | 'setModelReasoningLevel'
  | 'updateAgentAutoApprove'
> {
  return {
    updateAgentConfig: (patch) =>
      commit((s) => ({
        agentConfig: { ...s.agentConfig, ...patch }
      })),

    setAgentPermissionMode: (mode) =>
      commit((s) => ({
        agentConfig: { ...s.agentConfig, permissionMode: mode }
      })),

    setUseSeparateRoleModels: (enabled) =>
      commit((s) => ({
        agentConfig: {
          ...s.agentConfig,
          roles: {
            ...s.agentConfig.roles,
            useSeparateRoleModels: enabled
          }
        }
      })),

    updateAgentRole: (role, ref) =>
      commit((s) => ({
        agentConfig: {
          ...s.agentConfig,
          roles: { ...s.agentConfig.roles, [role]: ref }
        }
      })),

    setModelReasoningLevel: (modelKey, levelId) =>
      commit((s) => ({
        agentConfig: {
          ...s.agentConfig,
          modelReasoningLevels: {
            ...(s.agentConfig.modelReasoningLevels ?? {}),
            [modelKey]: levelId
          }
        }
      })),

    updateAgentAutoApprove: (key, value) =>
      commit((s) => ({
        agentConfig: {
          ...s.agentConfig,
          autoApprove: { ...s.agentConfig.autoApprove, [key]: value }
        }
      }))
  };
}
