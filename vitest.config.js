import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Vitest config using per-project environments (Vitest 5 `projects`).
// - "server" project: server/** and tests/** run in the Node environment.
// - "frontend" project: src/** (and tests/frontend/**) run in jsdom so
//   @testing-library/react works.
export default defineConfig({
  test: {
    globals: true,
    projects: [
      {
        test: {
          name: 'server',
          environment: 'node',
          // Property tests run 200 cases each; under machine load they can pass the 5 s default.
          testTimeout: 20_000,
          include: [
            'server/**/*.{test,spec}.{js,mjs,jsx}',
            'tests/**/*.{test,spec}.{js,mjs,jsx}',
          ],
          exclude: ['tests/frontend/**'],
        },
      },
      {
        plugins: [react()],
        test: {
          name: 'frontend',
          environment: 'jsdom',
          include: [
            'src/**/*.{test,spec}.{js,mjs,jsx}',
            'tests/frontend/**/*.{test,spec}.{js,mjs,jsx}',
          ],
        },
      },
    ],
  },
});
