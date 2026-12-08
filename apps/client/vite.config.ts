import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@yq-edu/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
      '@yq-edu/sim-engine': path.resolve(__dirname, '../../packages/sim-engine/src/index.ts'),
      '@yq-edu/curriculum': path.resolve(__dirname, '../../packages/curriculum/src/index.ts'),
    },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8780',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:8780',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          blockly: ['blockly'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
