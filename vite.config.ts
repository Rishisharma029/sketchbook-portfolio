import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    {
      name: 'protect-worker-secrets',
      configResolved(config) {
        config.server.fs.deny.push('**/.dev.vars', '**/.dev.vars.*');
      },
    },
  ],
});
