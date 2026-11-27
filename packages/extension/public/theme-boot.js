// 首帧前按已保存的主题或系统偏好设置背景与 data-gemini-mode，避免深色模式打开页面时闪白
(function () {
  var mode = 'system';
  try {
    var saved = window.localStorage.getItem('openside_theme_mode');
    if (saved === 'light' || saved === 'dark' || saved === 'system') mode = saved;
  } catch (e) {
    mode = 'system';
  }
  var dark = mode === 'dark';
  if (mode === 'system') {
    try {
      dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) {
      dark = false;
    }
  }
  var root = document.documentElement;
  root.setAttribute('data-gemini-mode', dark ? 'dark' : 'light');
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.style.backgroundColor = dark ? '#131314' : '#FFFFFF';
})();
