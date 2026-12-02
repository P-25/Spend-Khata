import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  // Relative base works on GitHub Pages (/spend-khata/) and inside the Android app.
  base: './',
  plugins: [preact()],
  server: {
    port: 5173,
    // `npm run dev` talks to the local test stack (local-stack/) through this proxy.
    proxy: {
      '/rest': { target: 'http://localhost:54321', changeOrigin: true, rewrite: (p) => p.replace(/^\/rest/, '') },
    },
  },
  build: { target: 'es2020' },
});
