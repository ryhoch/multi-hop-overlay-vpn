import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss(), autoprefixer()],
    },
  },
  server: {
    port: 5174,
  },
  build: {
    rollupOptions: {
      // @veil/p2p uses Node.js built-ins (dgram, crypto) — externalize so the
      // Vite browser bundle stays clean. In Electron the renderer loads it via
      // Node integration; in plain browser the dynamic import gracefully fails
      // and the GENESIS_NODES fallback takes over.
      external: (id: string) =>
        id === '@veil/p2p' || id.startsWith('node:') || id.startsWith('@veil/p2p/'),
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          motion: ['framer-motion'],
        },
      },
    },
  },
});
