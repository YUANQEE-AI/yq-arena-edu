import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ['three'],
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
    target: 'esnext',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('commonjsHelpers')) return 'react';
          const normalized = id.replace(/\\/g, '/');
          if (normalized.includes('/node_modules/@sparkjsdev/spark/')) return 'spark';
          if (normalized.includes('/node_modules/three/')) return 'three';
          if (normalized.includes('/node_modules/blockly/')) return 'blockly';
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'react';
          }
          return undefined;
        },
      },
    },
  },
});
