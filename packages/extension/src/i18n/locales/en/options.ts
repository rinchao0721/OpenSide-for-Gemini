import type { WidenDict } from '../../types';
import type { options as zhOptions } from '../zh/options';

export const options: WidenDict<typeof zhOptions> = {
  title: 'Settings',
  nav: {
    ariaLabel: 'Settings sections',
    models: 'Model Providers',
    routing: 'Models & Execution',
    mcp: 'MCP Bridge',
    security: 'Security & Shortcuts'
  },
  models: {
    capabilities: {
      vision: 'Supports image input',
      thinking: 'Thinking',
      tools: 'Tools'
    },
    protocols: {
      geminiApi: 'Gemini Native',
      vertexAi: 'Vertex AI',
      openaiCompat: 'OpenAI Compatible',
      anthropicCompat: 'Anthropic Compatible',
      geminiCli: 'Native Messaging',
      webSession: 'Web Session',
      custom: 'Custom'
    },
    presetGroups: {
      china: 'China Providers',
      global: 'Global & Aggregators',
      local: 'Local Deployment'
    },
    placeholders: {
      openaiModel: 'e.g. gpt-4o or gemini-3.5-flash',
      geminiModel: 'e.g. gemini-3.5-flash',
      anthropicModel: 'e.g. claude-sonnet-4-20250514',
      searchProviders: 'Search providers...',
      searchPresets: 'Search presets, protocols, or domains...',
      apiKeyLocalOptional: 'Optional for local services, or enter token',
      gcpAccessToken: 'Enter OAuth2 Access Token',
      vertexProxyUrl: 'e.g. http://127.0.0.1:8080/v1 (leave empty for Vertex AI)',
      searchModels: 'Search model ID or name...',
      manualModelId: 'Enter model ID, e.g. gemini-3.5-flash',
      customDefaultName: 'Custom',
      allowEmptyKey: 'Optional'
    },
    sidebar: {
      coreProviders: 'Core Providers',
      addedProviders: 'Added Providers',
      addProvider: 'Add Provider',
      enabledCount: '{n} enabled',
      experimentalBadge: 'Exp'
    },
    catalog: {
      backToConfig: 'Back',
      title: 'Add Provider',
      createCustomTitle: 'Create Custom Provider',
      createCustomDesc:
        'Supports OpenAI Compatible, Gemini Native, Anthropic Compatible, and keyless local servers',
      createNow: 'Create',
      presetModelsCount: '{n} preset models',
      addPreset: '+ Add'
    },
    header: {
      displayNameAria: 'Provider display name',
      protocolAria: 'API protocol',
      deleteProviderAria: 'Delete provider',
      toggleProviderAria: 'Toggle provider',
      statusOk: 'Connected · {ms} ms',
      statusError: 'Connection error',
      statusPending: 'Not tested',
      cliReadyWithMs: 'Ready · {ms} ms',
      cliReady: 'Ready',
      cliDisconnected: 'Host disconnected',
      keyAndFetchHint: 'Enter API key & fetch models first',
      cliHostAndFetchHint: 'Connect host & fetch models first'
    },
    auth: {
      sectionTitle: 'Authentication & Endpoint',
      getAiStudioKey: 'Get key in AI Studio',
      apiKeyLabel: 'API Key',
      localKeyOptionalHint: '(Optional for local services)',
      allowEmptyKey: 'Allow empty key',
      showKey: 'Show',
      hideKey: 'Hide',
      baseUrlLabel: 'API Host / Base URL',
      testConnection: 'Test connection',
      testing: 'Testing...',
      endpointPreview: 'Endpoint: {url}'
    },
    vertex: {
      sectionTitle: 'Vertex AI Configuration',
      projectIdLabel: 'GCP Project ID',
      regionLabel: 'Region',
      regionAria: 'Select GCP region',
      bearerTokenLabel: 'Bearer Token (required for direct connection)',
      proxyBaseUrlLabel: 'Custom ADC Proxy Base URL (optional)',
      authModeLabel: 'Auth Mode',
      authModeAria: 'Select Vertex auth mode',
      authModeAdcProxy: 'Local ADC Proxy',
      authModeBearerToken: 'Bearer Access Token'
    },
    cli: {
      sectionTitle: 'Native Messaging Host',
      defaultHint: 'Reuse your signed-in local Gemini CLI quota via Native Messaging',
      retest: 'Retest',
      probing: 'Probing...',
      permissionHint: 'Native messaging permission is required once to connect local Gemini CLI.',
      grantPermission: 'Grant permission',
      granting: 'Granting...'
    },
    webBridge: {
      sectionTitle: 'Web Session Bridge',
      openLoginPage: 'Open / Sign In',
      openingLoginPage: 'Opening...',
      openedGuideHint: 'Opened or focused {domain}. Sign in there, then click "Test connection".',
      readyHint: 'Focused your signed-in {domain} session tab.',
      openFailed: 'Failed to open {domain}. Open it manually and try again.',
      openUnavailable: 'Automatic tab opening is unavailable. Open {domain} manually.',
      retest: 'Test connection',
      testing: 'Testing...'
    },
    webBridgeNotice:
      'Web bridge reuses your signed-in {domain} session in Chrome for multi-turn chats, vision input, and browser tool calls; page updates may affect stability.',
    list: {
      sectionTitle: 'Models',
      countSummary: '{enabled} enabled / {total} total',
      fetchModels: 'Fetch models',
      fetching: 'Fetching...',
      manualAdd: 'Add manually',
      visionOnly: 'Vision only',
      selectAllVisible: 'Enable all',
      deselectAllVisible: 'Disable all',
      empty: 'No matching models',
      supportsVision: 'Supports image input',
      editModelAria: 'Edit model {id} config',
      toggleModelAria: 'Toggle model {id}',
      removeModelAria: 'Remove model {id}'
    },
    catalogUpdate: {
      button: 'Update model catalog',
      updating: 'Updating...',
      lastUpdated: 'Updated: {time}',
      neverUpdated: 'Using built-in catalog',
      success: 'Updated {count} model entries',
      denied: 'Permission for models.dev denied; using built-in catalog',
      failed: 'Update failed: {error}'
    },
    editDialog: {
      title: 'Edit Model Configuration',
      modelIdLabel: 'Model ID',
      smartConfigLabel: 'Smart Config',
      smartConfigHint: 'Automatically uses inferred metadata when enabled; turn off to override',
      sourceLabel: 'Source: {source}',
      sources: {
        provider: 'Provider',
        catalog: 'Model catalog',
        heuristic: 'Name heuristic'
      },
      contextWindowLabel: 'Context Window (Tokens)',
      maxOutputTokensLabel: 'Max Output Tokens',
      visionLabel: 'Vision Input',
      reasoningTemplateLabel: 'Parameter Template (JSON object)',
      reasoningTemplateHint: 'Use {{level}} as a placeholder for the active level ID',
      reasoningLevelsLabel: 'Reasoning Levels',
      usingTemplateLabel: 'Using template',
      customizeParams: 'Customize params',
      restoreTemplate: 'Use template',
      addLevel: 'Add level',
      newLevelPlaceholder: 'Level ID (e.g. low)',
      levelNameAria: 'Level name',
      setDefaultAria: 'Set as default level',
      defaultBadge: 'Default',
      moveUpAria: 'Move up',
      moveDownAria: 'Move down',
      removeLevelAria: 'Remove level',
      levelParamsLabel: 'Level Params (JSON object)',
      noReasoningLevels: 'No reasoning levels configured (thinking disabled)',
      extraParamsLabel: 'Extra Request Params (JSON object)',
      resetAuto: 'Reset to auto',
      invalidJsonObject: '{field} must be a valid JSON object',
      duplicateLevelId: 'Level IDs must be unique and non-empty',
      invalidPositiveInt: '{field} must be a positive integer',
      saved: 'Saved model config: {id}',
      resetDone: 'Reset to auto-inferred config: {id}'
    },
    customDialog: {
      title: 'Create Custom Provider',
      description:
        'Supports three standard protocols for gateways, compatible APIs, and local inference.',
      protocolLabel: 'API Protocol',
      protocolAria: 'Select API protocol',
      nameLabel: 'Provider Name',
      baseUrlLabel: 'Base URL',
      apiKeyLabel: 'API Key',
      allowEmptyKeyLocal: 'Allow empty key for local service',
      initialModelLabel: 'Initial Model ID (optional)',
      submit: 'Create Provider'
    },
    notify: {
      addedProvider: 'Added provider: {name}',
      createdCustom: 'Created custom provider ({protocol})',
      removedProvider: 'Provider deleted',
      providerEnabled: '{name} enabled',
      providerDisabled: '{name} disabled',
      nativeGranted: 'Permission granted, connecting to local host',
      nativeDenied: 'Native messaging permission not granted',
      pingOk: 'Connection succeeded: {ms} ms',
      pingFailed: 'Connection failed. Check your API key and network.',
      fetchedAdded: 'Fetched {total} models ({added} new, disabled by default)',
      fetchedAutoEnabled: 'Fetched {total} models; auto-enabled provider and default model',
      fetchedSynced: 'Model list synced ({total} models)',
      fetchFailed: 'Failed to fetch models',
      addedModel: 'Added model: {id}',
      removedModel: 'Removed model: {id}'
    }
  },
  routing: {
    defaultModel: {
      sectionTitle: 'Default Model',
      thinkingLabel: 'Thinking level',
      thinkingAria: 'Select default model thinking level',
      thinkingUnsupported: 'Thinking not supported',
      currentModelLabel: 'Current Model',
      currentModelAria: 'Current Model',
      noModelsPlaceholder: 'Enable a model in Model Providers first'
    },
    advanced: {
      sectionTitle: 'Advanced: Role-based Routing',
      followCurrentHint: 'Off · Using current model for all steps',
      toggleAria: 'Enable role-based routing',
      plannerLabel: 'Planning Model',
      plannerAria: 'Planning Model',
      plannerThinkingLabel: 'Planning model thinking level',
      plannerThinkingAria: 'Select planning model thinking level',
      smallFastLabel: 'Fast Locator Model',
      smallFastAria: 'Fast Locator Model'
    },
    automation: {
      sectionTitle: 'Auto-Approval & Execution',
      modeAsk: 'Ask before acting',
      modeAuto: 'Auto-run',
      modeFull: 'Full access',
      readPage: 'Read page structure',
      readPageAria: 'Auto-approve reading page structure',
      clickAndInput: 'Click & type',
      clickAndInputAria: 'Auto-approve click and type',
      formSubmit: 'Submit forms',
      formSubmitAria: 'Auto-approve form submission',
      executeJs: 'Run scripts',
      executeJsAria: 'Auto-approve script execution',
      temperatureLabel: 'Temperature ({value})',
      limitMaxStepsLabel: 'Limit Max Steps',
      limitMaxStepsAria: 'Toggle max steps limit',
      maxStepsUnlimited: 'Unlimited',
      maxRetriesLabel: 'Max Step Retries'
    }
  }
};
