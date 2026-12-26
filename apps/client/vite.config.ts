import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/** 构建后为 dist/assets/*.{js,css} 生成 .gz 预压缩副本，配合 @fastify/static preCompressed 实现零 CPU 局域网高速分发 */
function precompressAssetsPlugin(): Plugin {
  return {
    name: 'yq-precompress-gzip',
    apply: 'build',
    closeBundle() {
      const assetsDir = path.resolve(__dirname, 'dist/assets');
      if (!fs.existsSync(assetsDir)) return;
      for (const name of fs.readdirSync(assetsDir)) {
        if (!name.endsWith('.js') && !name.endsWith('.css')) continue;
        const full = path.join(assetsDir, name);
        const raw = fs.readFileSync(full);
        if (raw.length < 1024) continue;
        const gz = zlib.gzipSync(raw, { level: 9 });
        if (gz.length < raw.length * 0.92) {
          fs.writeFileSync(`${full}.gz`, gz);
        }
      }
    },
  };
}

const isDesktopBuild = process.env.VITE_DESKTOP_BUILD === '1' || process.env.VITE_TAURI_BUILD === '1';

export default defineConfig({
  base: isDesktopBuild ? './' : '/',
  plugins: isDesktopBuild ? [react(), tailwindcss()] : [react(), tailwindcss(), precompressAssetsPlugin()],
  // 让延迟加载的 Spark 与几何工具在开发时也共享同一份 Three.js ShaderChunk。
  optimizeDeps: {
    include: ['three', '@sparkjsdev/spark', 'three/examples/jsm/utils/BufferGeometryUtils.js'],
  },
  resolve: {
    dedupe: ['three'],
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@yq-edu/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts'),
      '@yq-edu/sim-engine': path.resolve(__dirname, '../../packages/sim-engine/src/index.ts'),
      '@yq-edu/curriculum/scenes': path.resolve(__dirname, '../../packages/curriculum/src/scenes.ts'),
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
          if (normalized.includes('/node_modules/lucide-react/')) return 'lucide';
          if (normalized.includes('/node_modules/element-china-area-data/')) return 'china-regions';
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
