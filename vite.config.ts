import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname ?? process.cwd();

export default defineConfig(() => {
  return {
    // Relative base path ensures assets and workers resolve on GitHub Pages (/repo-name/) and root domains.
    base: './',
    plugins: [
      {
        name: 'github-pages-root-entry',
        transformIndexHtml: {
          order: 'pre' as const,
          handler(html: string): string {
            return html
              .replace(/<!-- VITE_CSS_START -->[\s\S]*?<!-- VITE_CSS_END -->/, '')
              .replace(
                /<!-- VITE_JS_START -->[\s\S]*?<!-- VITE_JS_END -->/,
                '<script type="module" src="/src/main.tsx"></script>'
              );
          },
        },
      },
      react(),
      tailwindcss(),
      {
        name: 'sync-static-bundle-for-main-branch',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const distAssets = path.resolve(distDir, 'assets');
          const staticDir = path.resolve(rootDir, 'static');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distSrcAssets = path.resolve(distDir, 'src/assets');

          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distSrcAssets, {recursive: true, force: true});
          }

          if (fs.existsSync(distAssets)) {
            fs.rmSync(staticDir, {recursive: true, force: true});
            fs.mkdirSync(staticDir, {recursive: true});
            fs.cpSync(distAssets, staticDir, {recursive: true, force: true});
          }
        },
      },
    ],
    worker: {
      format: 'es' as const,
      rollupOptions: {
        output: {
          entryFileNames: 'assets/[name].js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          entryFileNames: 'assets/app.js',
          chunkFileNames: 'assets/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
