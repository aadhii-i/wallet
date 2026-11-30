import { defineConfig } from '@playwright/test';

process.env.CHAMELO_MOTION_E2E = '1';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'landing-motion.spec.ts',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3104',
    viewport: { width: 1440, height: 1000 },
    reducedMotion: 'no-preference',
    deviceScaleFactor: 3,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Deterministic software WebGL in the isolated browser, never a production setting.
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    },
  },
  webServer: {
    command: 'node scripts/serve-static.mjs',
    url: 'http://localhost:3104',
    reuseExistingServer: false,
    env: { PORT: '3104', NEXT_PUBLIC_API_URL: 'http://localhost:8080' },
  },
});
