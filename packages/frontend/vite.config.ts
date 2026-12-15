import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  esbuild: { target: 'es2022' },
  define: { __SYNTHETIC__: JSON.stringify(mode === 'synthetic') },
  build: { target: 'es2022', sourcemap: false },
}));
