import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.AGENTBUS_API_PORT || '4000';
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
        target: `http://localhost:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
