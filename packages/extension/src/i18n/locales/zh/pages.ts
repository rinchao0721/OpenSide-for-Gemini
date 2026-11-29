export const pages = {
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
