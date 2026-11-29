import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const enableExperimentalWebBridge = process.env.EXPERIMENTAL_WEB_BRIDGE !== '0';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __ENABLE_EXPERIMENTAL_WEB_BRIDGE__: JSON.stringify(enableExperimentalWebBridge)
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        sidepanel: resolve(__dirname, 'sidepanel.html'),
        options: resolve(__dirname, 'options.html'),
        pairing: resolve(__dirname, 'pairing.html'),
        blocked: resolve(__dirname, 'blocked.html'),
        offscreen: resolve(__dirname, 'offscreen.html'),
        gif_viewer: resolve(__dirname, 'gif_viewer.html')
      }
    }
  }
});
