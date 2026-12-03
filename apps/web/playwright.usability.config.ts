import { defineConfig, devices } from '@playwright/test';
import bitcoinConfig from './playwright.bitcoin.config';

process.env.QD_UI_E2E = '1';
const servers = Array.isArray(bitcoinConfig.webServer) ? bitcoinConfig.webServer : [];
export default defineConfig({
  ...bitcoinConfig,
  testMatch: 'wallet-usability.spec.ts',
  webServer: servers.map((server) => ({
    ...server,
    env: { ...server.env, ENABLE_SHARED_WALLETS: 'true' },
  })),
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } },
    },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
  ],
});
