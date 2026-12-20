import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: '/hq-admin/',
  publicDir: 'public-hq',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'rename-hq-html',
      enforce: 'post',
      generateBundle(_, bundle) {
        if (bundle['hq-admin.html']) {
          bundle['hq-admin.html'].fileName = 'index.html';
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../hq-admin-server/src/main/resources/static'),
    emptyOutDir: true,
    rollupOptions: {
      input: path.resolve(__dirname, 'hq-admin.html'),
    },
  },
});
