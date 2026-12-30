import { defineConfig, loadEnv, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function edxsoEnvGuardPlugin(mode: string): Plugin {
  return {
    name: 'edxso-build-env-security-guard',
    configResolved() {
      const env = loadEnv(mode, process.cwd(), '');
      const apiBase = (env.VITE_API_BASE_URL || '/api').trim();

      if (mode === 'production') {
        const forbidden = [/localhost/i, /127\.0\.0\.1/, /^http:\/\//i];
        for (const pattern of forbidden) {
          if (pattern.test(apiBase)) {
            throw new Error(
              `[SECURITY GATE] Refusing to build production frontend: VITE_API_BASE_URL="${apiBase}" matches forbidden pattern ${pattern}. Use same-origin "/api".`
            );
          }
        }
      }

      const forbiddenSecretKeys = [
        'VITE_SUPABASE_SERVICE_ROLE_KEY',
        'VITE_DATABASE_URL',
        'VITE_REDIS_PASSWORD',
        'VITE_LOCAL_DEMO_JWT_SECRET',
      ];
      for (const key of forbiddenSecretKeys) {
        if (env[key]) {
          throw new Error(
            `[SECURITY GATE] Server secret "${key}" must NEVER be prefixed with VITE_ or exposed to the browser bundle.`
          );
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), edxsoEnvGuardPlugin(mode)],
  build: {
    outDir: 'dist',
    sourcemap: false, // Never publish sourcemaps in production bundle to reduce reverse-engineering surface
    target: 'es2022',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
}));
