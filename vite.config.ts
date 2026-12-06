import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Serve app.html on '/' during vite dev while keeping root index.html built for GitHub Pages
function devEntryRewrite(): Plugin {
  return {
    name: 'dev-entry-rewrite',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/' || req.url?.startsWith('/?') || req.url === '/index.html') {
          const query = req.url?.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
          req.url = `/app.html${query}`;
        }
        next();
      });
    },
  };
}

// Keep PWA manifest and icon paths relative to app root in production build without Vite hashing them into assets/
function pwaRelativePaths(): Plugin {
  return {
    name: 'pwa-relative-paths',
    transformIndexHtml(html, ctx) {
      if (!ctx.bundle) return html;
      return html
        .replace(/href="\/manifest\.json"/g, 'href="./manifest.json"')
        .replace(/href="\/icon-192\.png"/g, 'href="./icon-192.png"');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), devEntryRewrite(), pwaRelativePaths()],
  build: {
    rollupOptions: {
      input: path.resolve(__dirname, 'app.html'),
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          firebase: ['firebase/app', 'firebase/firestore', 'firebase/auth'],
          xlsx: ['xlsx'],
          scanner: ['html5-qrcode'],
        }
      }
    }
  }
});
