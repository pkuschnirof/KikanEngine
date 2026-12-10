import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// App movil para celulares de deposito/fabrica/reparto. En dev, /api se proxea
// al motor kawa/sazanami en 127.0.0.1:4000 (mismo contrato que la web).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
});
