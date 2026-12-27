import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// PALCO_DEV_PORT points the dev UI at a scratch server, so development never edits real workspaces.
const port = process.env.PALCO_DEV_PORT || '4747';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist/web', emptyOutDir: true, chunkSizeWarningLimit: 2000, assetsInlineLimit: 0 },
  server: {
    port: 5747,
    proxy: {
      '/api': `http://127.0.0.1:${port}`,
      '/ws': { target: `ws://127.0.0.1:${port}`, ws: true },
    },
  },
});
