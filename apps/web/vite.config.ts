import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Environment variables live in the monorepo root `.env` (see root `.env.example`).
const ENV_DIR = '../..';

/**
 * Vite follows a `NODE_ENV=development` found in a `.env` file even for `vite build`: the
 * bundle would then carry React's development build and the development JSX transform
 * (source paths, slower rendering). The root `.env` is shared with the API, so this
 * refuses such a production build instead of shipping it silently.
 */
function requireProductionNodeEnv(): Plugin {
  return {
    name: 'qhse:require-production-node-env',
    apply: 'build',
    configResolved(config) {
      if (config.mode === 'production' && !config.isProduction) {
        throw new Error(
          'Production build with NODE_ENV=development: remove NODE_ENV from the root .env ' +
            '(the API defaults to development) or build with --mode development.',
        );
      }
    },
  };
}

export default defineConfig({
  envDir: ENV_DIR,
  plugins: [react(), tailwindcss(), requireProductionNodeEnv()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
    unstubGlobals: true,
    env: { VITE_API_BASE_URL: 'http://api.test/api/v1' },
  },
});
