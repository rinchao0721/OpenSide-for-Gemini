export const runtime = {
  background: {
    invalidSender: '非法消息来源',
    pairingLocked: '配对码错误次数过多，本次配对已拒绝',
    pairingCodeInvalid: '配对码校验失败或请求已失效，请核对终端显示的配对码',
    pairingHostDisconnected: '未连接到本地桥接宿主或配对请求已失效',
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
    },
    bridge: {
      missingNativePermission: '尚未授予本机通信权限（nativeMessaging），请在配置中心授权后使用。',
      connectNativeUnavailable: 'chrome.runtime.connectNative 不可用',
      connectFailed: '无法连接本地 Native Messaging 宿主',
      hostNotInstalled: '本地 Native Messaging 宿主未安装或连接已断开',
      hostNotConnected: '本地 Native Messaging 宿主未安装或未连接',
      mcpHostDisconnected: '本地 MCP 桥接宿主未连接，无法执行外部 MCP 工具',
      mcpBridgeOffline: '本地 MCP 桥接宿主未连接',
      sendFrameFailed: '发送 Native Messaging 帧失败',
      hostDisconnected: '本地 Native Messaging 宿主连接已断开',
      cliHostNotConnected: '本地 Native Messaging 宿主未连接，请先运行宿主安装脚本并重载扩展',
      cliHostUnexpectedDisconnect: '本地 Native Messaging 宿主意外断开，CLI 执行已终止',
      cliStartFailed: '向本地宿主发送 CLI 启动指令失败',
      rpcTimeout: '本地桥接请求超时 ({requestId})',
      rpcUnavailable: '本地 Native Messaging 宿主连接不可用',
      permissionDeniedOrTimeout: '用户拒绝了本次外部操作授权，或授权请求已超时'
    }
  },
  notifications: {
    schedulerReminderTitle: '定时任务提醒：{title}',
    schedulerFailedTitle: '定时任务执行失败：{title}',
    schedulerStoppedTitle: '定时任务已停止：{title}',
    schedulerCompletedTitle: '定时任务已完成：{title}',
    mcpPermissionTitle: '外部客户端请求操作授权',
    mcpPermissionBody: '{clientName} 请求在 {domain} 执行「{actionLabel}」（{targetLabel}）',
    mcpPermissionAllowOnce: '允许一次',
    mcpPermissionReject: '拒绝'
  },
  content: {
    indicator: {
      operating: 'Gemini 正在操作此页面',
      stop: '停止',
      recording: '正在录制工作流步骤...'
    }
  },
  offscreen: {
    noFrames: '没有可编码的截图帧',
    canvas2dInitFailed: 'Offscreen Canvas 2D 上下文初始化失败',
    audioContextUnsupported: '当前运行环境不支持 AudioContext',
    invalidGifSize: '无效的 GIF 画布尺寸: {width}x{height}',
    gifRequiresFrame: 'GIF 编码至少需要 1 帧图像数据',
    gifBufferTooSmall: '第 {index} 帧 RGBA 缓冲区长度不足：期望至少 {expected}，实际 {actual}'
  }
} as const;
