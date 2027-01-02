import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served by the Node server at /designer: keep the base in sync.
export default defineConfig({
  plugins: [react()],
  base: '/designer/',
  server: {
    // `npm run dev` proxies API calls to the local backend (npm start in the repo root)
    proxy: {
      '/odata': 'http://localhost:4004',
      '/api': 'http://localhost:4004'
    }
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1600 } // one file: loaded once, then the browser has it
});
