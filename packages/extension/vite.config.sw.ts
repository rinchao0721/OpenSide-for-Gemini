import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// 默认启用实验性网页桥接；商店打包脚本传入 EXPERIMENTAL_WEB_BRIDGE=0 时剔除
const enableExperimentalWebBridge = process.env.EXPERIMENTAL_WEB_BRIDGE !== '0';

// 独立打包 Service Worker 单文件产物
export default defineConfig({
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__: JSON.stringify(enableExperimentalWebBridge)
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: resolve(__dirname, 'src/background/service-worker.ts'),
      formats: ['es'],
      fileName: () => 'service-worker.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
});
