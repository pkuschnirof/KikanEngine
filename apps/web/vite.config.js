import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Consola de escritorio Yujin ERP. En desarrollo, /api se proxea al motor
// kawa/sazanami levantado en 127.0.0.1:4000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
  // `vite preview` sirve el build de dist (servidor estatico, estable); replica el
  // proxy de /api al motor en 4000 para poder ver la consola sobre el bundle compilado.
  preview: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
});
