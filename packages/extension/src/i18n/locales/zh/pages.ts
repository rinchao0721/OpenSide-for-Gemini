export const pages = {
  pairing: {
    title: 'MCP 客户端请求配对',
    subtitle: '一个本地程序想要控制浏览器',
    codePrompt: '输入 MCP 客户端终端里显示的配对码',
    codePlaceholder: '例如 GMC-1234',
    clientLabel: '客户端',
    unnamedClient: '未命名客户端',
    endpointLabel: '连接端点',
    securityNote: '批准后只能操作受控标签页，黑名单和点击审批照常生效。',
    reject: '拒绝',
    approve: '批准配对',
    verifying: '核验中...',
    submitting: '提交中...',
    approvedMessage: '已批准配对，你可以返回客户端继续执行任务。',
    rejectedMessage: '已拒绝此次连接请求，未授予浏览器控制权限。',
    errors: {
      expiredOrMissing: '配对请求已过期或不存在，请在外部客户端重新发起连接。',
      missingRequestId: '缺少配对请求编号，无法提交决策。',
      missingCode: '请输入 MCP 客户端终端里显示的配对码。',
      submitFailed: '提交配对决策失败，请确认宿主连接状态。'
    }
  },
  blocked: {
    title: '这个网站已被安全规则拦截',
    description: 'OpenSide 不会读取、截图或操作此页面。',
    siteLabel: '网站',
    ruleLabel: '命中规则',
    fallbackDomain: '未指定受限页面',
    fallbackRule: '本地安全规则',
    back: '返回',
    securitySettings: '安全设置'
  },
  gifViewer: {
    title: '操作回放',
    loading: '正在读取本地 GIF 导出记录...',
    emptyTitle: '暂无已导出的操作回放 GIF',
    emptyDesc: '在侧边栏中完成网页操作后，可通过斜杠菜单中的「导出操作 GIF」将操作过程编码并保存至此。',
    framesLabel: '帧数',
    durationLabel: '时长',
    sizeLabel: '大小',
    createdLabel: '生成于',
    unknownTime: '未知时间',
    download: '下载 GIF',
    delete: '删除',
    recentTitle: '最近导出',
    recentCount: '{count} 条',
    clearAll: '清空全部',
    altReplay: '操作回放 {id}',
    notice: {
      downloadStarted: '已开始下载 {filename}',
      downloadFailed: '触发下载失败，请右键动图另存为',
      deletedOne: '已删除该条导出记录',
      clearedAll: '已清空全部 GIF 导出记录'
    }
  }
} as const;
