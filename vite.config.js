import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Same lookup as server/index.js (apiPortFromEnv), so one variable moves both ends.
const apiPort = process.env.AGENTBUS_API_PORT || process.env.PORT || '4000';
const frontendPort = Number(process.env.AGENTBUS_FRONTEND_PORT) || 5173;

// Vite config for the AgentBus Mission Control frontend.
// The frontend runs on a fixed port and proxies /api to the local API process.
export default defineConfig({
  plugins: [react()],
  server: {
    port: frontendPort,
    strictPort: true,
    proxy: {
      '/api': {
        // 127.0.0.1, not localhost: the API binds IPv4 loopback only, and localhost may resolve to ::1.
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
