// 编译期控制实验性网页桥接通道，纯净商店构建由 Vite 常量折叠移除相关分支
export function isExperimentalWebBridgeEnabled(): boolean {
  return (
    typeof __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ !== 'undefined' &&
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__ === true
  );
}
