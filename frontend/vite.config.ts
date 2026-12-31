import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server on :5173 with a proxy so the frontend can call /api/* without CORS
// fuss (CORS is also enabled server-side as a belt-and-braces measure).
// VITE_PROXY_TARGET lets the optional Docker setup point at the backend service.
const target = process.env.VITE_PROXY_TARGET ?? 'http://localhost:8000';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target,
        changeOrigin: true,
      },
    },
  },
});
