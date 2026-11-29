import { contentIndicator } from './contentIndicator';

export const runtime = {
  background: {
    invalidSender: '非法消息来源',
    noActiveTab: '未找到可用的活动标签页',
    scheduler: {
      audioUnsupported: '当前运行环境不支持音频播放通道',
      audioNoResponse: 'Offscreen 音频播放无响应',
      alarmsUnavailable: 'chrome.alarms API 不可用',
      taskNotFound: '未找到定时任务: {taskId}',
      notifiedSummary: '已触发到点提醒，点击系统通知可打开侧边栏预填执行',
      missingCredentials: '未配置有效的模型服务商或 API Key，无法后台静默执行定时任务',
      timedOutSummary: '执行超时（已超过 10 分钟限制并自动中止）',
      stoppedSummary: '已手动停止',
      completedFallback: '后台执行完成',
      incompleteFallback: '后台执行未完成'
    },
    recorder: {
      titleWithDomain: '{domain} 自动化流程',
      titleWithLabel: '录制流程 · {label}',
      titleFallback: '网页录制工作流',
      noActiveTab: '未找到可录制的活动标签页',
      noNormalTab: '未找到可录制的普通网页标签页，请先打开目标网页后再开始录制',
      restrictedUrl: '受限浏览器页面不支持工作流录制: {url}',
      blankPage: '空白页',
      blockedDomain: '当前站点命中本地高危黑名单 ({rule})，禁止录制',
      blockedPage: '受限页面禁止录制: {url}',
      injectFailed: '注入页面录制脚本失败：{error}',
      stoppedRestricted: '页面已跳转至受限协议页，已安全停止录制',
      stoppedBlocked: '页面进入高危黑名单 ({rule})，已安全停止录制'
    }
  },
  notifications: {
    schedulerReminderTitle: '定时任务提醒：{title}',
    schedulerFailedTitle: '定时任务执行失败：{title}',
    schedulerStoppedTitle: '定时任务已停止：{title}',
    schedulerCompletedTitle: '定时任务已完成：{title}'
  },
  content: {
    indicator: contentIndicator
  },
  offscreen: {
    noFrames: '没有可编码的截图帧',
    canvas2dInitFailed: 'Offscreen Canvas 2D 上下文初始化失败',
    audioContextUnsupported: '当前运行环境不支持 AudioContext',
    invalidGifSize: '无效的 GIF 画布尺寸: {width}x{height}',
    gifRequiresFrame: 'GIF 编码至少需要 1 帧图像数据',
    gifBufferTooSmall: '第 {index} 帧 RGBA 缓冲区长度不足：期望至少 {expected}，实际 {actual}'
  },
  session: {
    newChat: '新对话',
    thinking: '思考中...',
    taskStopped: '任务已停止。',
    taskCompleted: '任务已执行完成。',
    interruptedByPanelClose: '任务因面板关闭而中断',
    abortedByGroupClose: '标签组已关闭，当前任务已中止',
    abortedBySessionDelete: '已删除当前会话，推理任务已中止',
    abortedByFloatingStop: '已通过网页悬浮停止按钮中止当前推理',
    otherGroupRunning: '另一个标签组的任务正在运行，可先停止后再发起',
    shortcutDomainMismatch: '当前站点与该快捷指令绑定域名不匹配',
    modelUnavailableGuide:
      '当前选择的模型尚未启用或不可用。\n请在配置中心启用对应服务商与模型后再发起对话。',
    credentialsNotReadyFallback: '服务商凭证未就绪',
    credentialsGuide: '{reason}。\n请先在配置中心填写有效 API Key 或代理地址后重试。',
    indicatorThinking: '{model} 正在思考与规划',
    indicatorStep: '{model} 正在执行 ({step}/{maxSteps})',
    indicatorStepUnlimited: '{model} 正在执行（第 {step} 步）',
    indicatorWaitingPlan: '等待批准执行计划',
    indicatorWaitingConfirm: '等待您的确认',
    indicatorOperating: '{model} 正在操作此页面',
    domainWhitelisted: '已将 {domain} 写入站点白名单',
    unknownError: '未知错误',
    checkConfigOrNetwork: '请检查模型服务配置或网络连通性。',
    executionInterrupted: '{prefix}\n\n执行中断：{error}',
    executionFailed: '执行失败：{error}',
    executionException: '推理过程中发生异常：{message}',
    compactNoMessages: '当前会话暂无可压缩的消息',
    compactEnableModelFirst: '请先在配置中心启用主模型',
    compactCredentialsNotConfigured: '服务商凭证未配置',
    compactCredentialsGuide: '无法压缩对话历史：{reason}。\n请前往配置中心完成配置后重试。',
    compactNoTextHistory: '当前会话暂无有效文本历史',
    compactSummaryPrefix: '【会话上下文已压缩摘要】\n{summary}',
    compactSuccess: '会话上下文已压缩为精炼摘要',
    compactFailed: '压缩摘要失败：{message}',
    planApprovedToast: '已批准执行计划',
    planRejectedToast: '请在下方输入对计划的调整要求',
    screenshotRestricted: '当前页面受限或暂不支持截屏，无法附加截图',
    screenshotCaptured: '已捕获当前标签页真实截图',
    recordingStarted: '已开始录制页面操作流程',
    recordingStartFailed: '无法启动操作录制',
    recordingStopFailed: '停止操作录制失败',
    recordingNoSteps: '已停止录制，未捕获到可保存的操作步骤',
    gifExported: '已生成操作回放 GIF 并在新标签页打开',
    gifNoFrames: '暂无可导出的录制帧，请先执行操作或使用 GIF 工具录制帧',
    screenshotOmitted: '[截图已省略]',
    previewOmitted: '[预览图已省略]'
  },
  settings: {
    customProviderName: '自定义',
    providerNotFound: '未找到指定服务商',
    fetchModelsFailed: '拉取模型列表失败',
    taskNotRunYet: '尚未执行',
    justNow: '刚刚',
    unnamedTask: '未命名定时任务'
  },
  chrome: {
    previewPageTitle: '当前浏览页面（预览模式）',
    noSwResponse: '未收到 Service Worker 响应',
    previewNeedExtensionForTools: '当前处于普通网页预览环境，请在 Chrome 中加载扩展后再实机执行引擎工具。',
    previewNoDebugger: '当前处于普通网页预览环境，无法操作 Chrome Debugger。',
    previewNeedExtensionPermission: '当前处于普通网页预览环境，请在 Chrome 扩展中授权。',
    previewNoWorkflowStart: '当前处于普通网页预览环境，请在 Chrome 扩展中启动工作流录制。',
    previewNoWorkflowStop: '当前处于普通网页预览环境，无法停止工作流录制。',
    previewNoGifExport: '当前处于普通网页预览环境，请在 Chrome 扩展中生成并查看回放 GIF。',
    previewNoScheduleRun: '当前处于普通网页预览环境，无法在后台试跑定时任务。',
    previewNoSoundTest: '当前处于普通网页预览环境，无法播放扩展提示音。'
  },
  speech: {
    notAllowed: '未授予麦克风权限，请在浏览器地址栏或扩展设置中允许使用麦克风。',
    serviceNotAllowed: '当前浏览器环境禁用了语音识别服务，无法启动听写。',
    audioCapture: '未检测到可用麦克风设备，请检查音频输入设备连接。',
    noSpeech: '未识别到有效语音内容，请靠近麦克风后重试。',
    network: '语音识别服务网络连接失败，请检查网络环境后重试。',
    unknownError: '语音听写发生异常，请稍后重试。',
    unsupported: '当前环境不支持 Web Speech API 语音听写，请直接键入指令。',
    startFailedWithDetail: '无法启动语音听写：{detail}',
    startFailedPermission: '无法启动语音听写，请检查麦克风权限。'
  },
  shortcut: {
    domainUnavailable: '快捷指令 {command} 仅限在 {boundDomain} 站点运行，当前页面域名不可用。',
    domainMismatch: '快捷指令 {command} 已绑定站点 {boundDomain}，当前页面为 {current}，已阻止误触发。',
    everyHours: '每 {hours} 小时',
    everyMinutes: '每 {minutes} 分钟',
    dailyAt: '每天 {time}',
    weekdaysAt: '工作日 {time}',
    weeklyAt: '每周{days} {time}',
    weekdayJoiner: '、',
    weekdays: {
      sun: '日',
      mon: '一',
      tue: '二',
      wed: '三',
      thu: '四',
      fri: '五',
      sat: '六'
    }
  },
  provider: {
    experimentalWebDisabled: '网页桥接为实验性通道，当前构建版本暂未启用，请切换至其他可用服务商。',
    disabled: '服务商「{name}」当前未启用',
    missingApiKey: '服务商「{name}」缺少 API Key',
    missingGcpTarget: '服务商「{name}」缺少 GCP Project ID 或区域（Location）',
    missingVertexAuth: '服务商「{name}」缺少 Bearer Token，且未配置 ADC 本地代理 Base URL',
    missingBaseUrl: '服务商「{name}」缺少 Base URL',
    unsupportedProtocol: '不支持的服务商协议: {protocol}'
  }
} as const;
