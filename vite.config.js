import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The Vite app lives in ./client and builds to ./dist, which Express serves.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:10000',
    },
  },
});
