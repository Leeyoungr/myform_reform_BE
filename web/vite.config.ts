import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => {
  // 개발용 토큰 (VITE_ 접두사 금지)
  const env = loadEnv(mode, import.meta.dirname, '');
  const token = env.DEV_USER_TOKEN;

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        // API 프록시
        '/myform_reform': {
          target: env.API_ORIGIN || 'http://localhost:3001',
          // 토큰 주입
          headers: token ? { Authorization: `Bearer ${token}` } : undefined
        }
      }
    },
    test: {
      // Esc·포커스는 실제 브라우저에서만 확인 가능
      browser: {
        enabled: true,
        headless: true,
        screenshotFailures: false,
        provider: playwright({ launchOptions: { channel: 'chrome' } }),
        instances: [{ browser: 'chromium' }]
      }
    }
  };
});
