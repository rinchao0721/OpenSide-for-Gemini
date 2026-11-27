import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// 独立打包全站无障碍树提取脚本（零外部依赖 IIFE）
export default defineConfig({
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production')
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: resolve(__dirname, 'src/content/accessibility-tree.ts'),
      name: 'GeminiA11yTree',
      formats: ['iife'],
      fileName: () => 'content/accessibility-tree.js'
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true
      }
    }
  }
});
