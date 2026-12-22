import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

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
    }
  };
});
