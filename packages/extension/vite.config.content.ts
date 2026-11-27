import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// 独立打包零依赖 IIFE Content Script，避免 MV3 不支持 ESM chunk import 的问题
export default defineConfig({
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production')
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: resolve(__dirname, 'src/content/visual-indicator.ts'),
      name: 'GeminiVisualIndicator',
      formats: ['iife'],
      fileName: () => 'content/visual-indicator.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
});
