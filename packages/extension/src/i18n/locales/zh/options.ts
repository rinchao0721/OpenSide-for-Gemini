export const options = {
  title: '设置',
  nav: {
    ariaLabel: '设置分组',
    models: '模型服务',
    routing: '模型与执行',
    mcp: 'MCP 桥接',
    security: '安全与快捷指令'
  },
  models: {
    capabilities: {
      vision: '支持图片读取',
      thinking: '思考',
      tools: '工具'
    },
    protocols: {
      geminiApi: 'Gemini 原生',
      vertexAi: 'Vertex AI',
      openaiCompat: 'OpenAI 兼容',
      anthropicCompat: 'Anthropic 兼容',
      geminiCli: 'Native Messaging',
      webSession: 'Web Session',
      custom: '自定义'
    },
    presetGroups: {
      china: '国内常用',
      global: '国际与聚合',
      local: '本地部署'
    },
    placeholders: {
      openaiModel: '例如：gpt-4o 或 gemini-3.5-flash',
      geminiModel: '例如：gemini-3.5-flash',
      anthropicModel: '例如：claude-sonnet-4-20250514',
      searchProviders: '搜索服务商...',
      searchPresets: '搜索预设厂商、协议或域名...',
      apiKeyLocalOptional: '本地服务可留空，或填写访问令牌',
      gcpAccessToken: '输入 OAuth2 Access Token',
      vertexProxyUrl: '例如 http://127.0.0.1:8080/v1（留空则直连 Vertex AI 官方端点）',
      searchModels: '搜索模型 ID 或名称...',
      manualModelId: '输入模型 ID，如 gemini-3.5-flash',
      customDefaultName: '自定义',
      allowEmptyKey: '可留空'
    },
    sidebar: {
      coreProviders: '核心服务商',
      addedProviders: '已添加供应商',
      addProvider: '添加供应商',
      enabledCount: '{n} 个已启用',
      experimentalBadge: '实验'
    },
    catalog: {
      backToConfig: '返回配置',
      title: '添加供应商',
      createCustomTitle: '创建自定义供应商',
      createCustomDesc: '支持 OpenAI 兼容、Gemini 原生与 Anthropic 兼容三协议及本地免 Key 服务',
      createNow: '立即创建',
      presetModelsCount: '预设 {n} 个模型',
      addPreset: '+ 添加'
    },
    header: {
      displayNameAria: '供应商显示名称',
      protocolAria: '接口协议',
      deleteProviderAria: '删除供应商',
      toggleProviderAria: '启停服务商',
      statusOk: '已连通 · {ms} ms',
      statusError: '连接异常',
      statusPending: '待检测',
      cliReadyWithMs: '已就绪 · {ms} ms',
      cliReady: '已就绪',
      cliDisconnected: '未连接本地宿主',
      keyAndFetchHint: '先填写密钥并拉取模型',
      cliHostAndFetchHint: '先连接本地宿主并拉取模型'
    },
    auth: {
      sectionTitle: '连接鉴权与接口地址',
      getAiStudioKey: '去 AI Studio 获取 Key',
      apiKeyLabel: 'API 密钥',
      localKeyOptionalHint: '（本地服务可留空）',
      allowEmptyKey: '允许免填密钥',
      showKey: '显示',
      hideKey: '隐藏',
      baseUrlLabel: 'API Host / Base URL',
      testConnection: '测试连接',
      testing: '检测中...',
      endpointPreview: '拼接端点：{url}'
    },
    vertex: {
      sectionTitle: 'Vertex AI 企业配置',
      projectIdLabel: 'GCP Project ID',
      regionLabel: '区域',
      regionAria: '选择 GCP 区域',
      bearerTokenLabel: 'Bearer Token（直连时必填）',
      proxyBaseUrlLabel: '自定义 ADC 代理 Base URL（可选）',
      authModeLabel: '鉴权模式',
      authModeAria: '选择 Vertex 鉴权模式',
      authModeAdcProxy: '本地 ADC 代理通道',
      authModeBearerToken: 'Bearer Access Token'
    },
    cli: {
      sectionTitle: 'Native Messaging 本地宿主',
      defaultHint: '通过 Native Messaging 复用本机已登录的 Gemini CLI 额度',
      retest: '重测连接',
      probing: '探测中...',
      permissionHint: '连接本机 Gemini CLI 需一次性授予本机进程通信权限。',
      grantPermission: '授予本机通信权限',
      granting: '授权中...'
    },
    webBridge: {
      sectionTitle: '网页会话通道',
      openLoginPage: '打开 / 登录网页',
      openingLoginPage: '正在打开...',
      openedGuideHint: '已打开或前置 {domain} 登录页，完成登录后请点击「测试连接」验证。',
      readyHint: '已前置已就绪的 {domain} 会话标签页。',
      openFailed: '打开网页标签页失败，请手动打开 {domain} 后重试。',
      openUnavailable: '当前版本未提供打开网页标签页功能，请手动打开 {domain}。',
      retest: '测试连接',
      testing: '检测中...'
    },
    webBridgeNotice:
      '网页桥接复用当前 Chrome 已登录的 {domain} 会话执行对话、识图与工具调用；页面结构更新时可能短暂受影响。',
    list: {
      sectionTitle: '模型列表',
      countSummary: '已启用 {enabled} / 共 {total}',
      fetchModels: '拉取模型列表',
      fetching: '拉取中...',
      manualAdd: '手动添加',
      visionOnly: '仅看支持读图',
      selectAllVisible: '全选当前',
      deselectAllVisible: '取消当前',
      empty: '暂无匹配的模型条目',
      supportsVision: '支持图片读取',
      editModelAria: '编辑模型 {id} 配置',
      toggleModelAria: '启停模型 {id}',
      removeModelAria: '移除模型 {id}'
    },
    catalogUpdate: {
      button: '更新模型数据',
      updating: '更新中...',
      lastUpdated: '上次更新：{time}',
      neverUpdated: '使用内置模型数据',
      success: '已更新 {count} 个模型数据',
      denied: '未授予 models.dev 访问权限，继续使用内置数据',
      failed: '更新失败：{error}'
    },
    editDialog: {
      title: '编辑模型配置',
      modelIdLabel: '模型 ID',
      smartConfigLabel: '智能配置',
      smartConfigHint: '开启时自动使用推断参数，关闭后可手动覆盖各项配置',
      sourceLabel: '推断来源：{source}',
      sources: {
        provider: '服务商',
        catalog: '模型数据',
        heuristic: '名称推断'
      },
      contextWindowLabel: '上下文窗口（Tokens）',
      maxOutputTokensLabel: '最大输出 Token',
      visionLabel: '图片输入',
      reasoningTemplateLabel: '参数模板（JSON 对象）',
      reasoningTemplateHint: '可用 {{level}} 占位符表示当前档位 ID',
      reasoningLevelsLabel: '推理档位',
      usingTemplateLabel: '使用模板',
      customizeParams: '自定义参数',
      restoreTemplate: '恢复使用模板',
      addLevel: '添加档位',
      newLevelPlaceholder: '档位 ID（如 low）',
      levelNameAria: '档位名称',
      setDefaultAria: '设为默认档位',
      defaultBadge: '默认',
      moveUpAria: '上移档位',
      moveDownAria: '下移档位',
      removeLevelAria: '删除档位',
      levelParamsLabel: '档位参数（JSON 对象）',
      noReasoningLevels: '当前未配置推理档位（视为不支持思考）',
      extraParamsLabel: '额外请求参数（JSON 对象）',
      resetAuto: '恢复自动推断',
      invalidJsonObject: '{field} 必须是合法的 JSON 对象',
      duplicateLevelId: '档位 ID 不能重复且不能为空',
      invalidPositiveInt: '{field} 必须为正整数',
      saved: '已保存模型配置：{id}',
      resetDone: '已恢复自动推断：{id}'
    },
    customDialog: {
      title: '创建自定义供应商',
      description: '支持三类主流协议，适用于代理网关、开源兼容服务与本地推理。',
      protocolLabel: '接口协议',
      protocolAria: '选择接口协议',
      nameLabel: '供应商名称',
      baseUrlLabel: 'Base URL',
      apiKeyLabel: 'API 密钥',
      allowEmptyKeyLocal: '本地服务允许免填密钥',
      initialModelLabel: '初始模型 ID（可选）',
      submit: '创建供应商'
    },
    notify: {
      addedProvider: '已添加供应商：{name}',
      createdCustom: '已创建自定义供应商（{protocol}）',
      removedProvider: '已删除供应商',
      providerEnabled: '{name} 已启用',
      providerDisabled: '{name} 已停用',
      nativeGranted: '已授予本机通信权限，正在连接本地宿主',
      nativeDenied: '未授予本机通信权限',
      pingOk: '连通性检测通过：{ms} ms',
      pingFailed: '连通性检测失败，请检查密钥与网络配置',
      fetchedAdded: '已拉取远端完整列表，新增 {added} 个默认未启用模型（共 {total} 个）',
      fetchedAutoEnabled: '已拉取 {total} 个模型，并自动启用服务商与默认模型',
      fetchedSynced: '远端列表已同步，共 {total} 个模型',
      fetchFailed: '拉取模型列表失败',
      addedModel: '已添加模型：{id}',
      removedModel: '已移除模型：{id}'
    }
  },
  routing: {
    defaultModel: {
      sectionTitle: '默认模型',
      thinkingLabel: '思考强度',
      thinkingAria: '选择默认模型思考强度',
      thinkingUnsupported: '当前模型不支持思考',
      currentModelLabel: '当前模型',
      currentModelAria: '当前模型',
      noModelsPlaceholder: '请先在模型服务中启用模型'
    },
    advanced: {
      sectionTitle: '高级：分角色路由',
      followCurrentHint: '未开启 · 全流程跟随当前模型',
      toggleAria: '开启分角色路由',
      plannerLabel: '任务规划模型',
      plannerAria: '任务规划模型',
      plannerThinkingLabel: '规划模型思考强度',
      plannerThinkingAria: '选择规划模型思考强度',
      smallFastLabel: '快速定位模型',
      smallFastAria: '快速定位模型'
    },
    automation: {
      sectionTitle: '自动化审批与执行参数',
      modeAsk: '执行前询问',
      modeAuto: '自动托管',
      modeFull: '完全访问',
      readPage: '读取页面结构',
      readPageAria: '读取页面结构自动放行',
      clickAndInput: '点击与输入',
      clickAndInputAria: '点击与输入自动放行',
      formSubmit: '表单提交',
      formSubmitAria: '表单提交自动放行',
      executeJs: '脚本执行',
      executeJsAria: '脚本执行自动放行',
      temperatureLabel: 'Temperature（{value}）',
      limitMaxStepsLabel: '限制最大步数',
      limitMaxStepsAria: '切换是否限制最大步数',
      maxStepsUnlimited: '不限制',
      maxRetriesLabel: '单步重试次数'
    }
  }
} as const;
