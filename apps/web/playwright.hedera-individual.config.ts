import { defineConfig } from '@playwright/test';
import base from './playwright.bitcoin.config';

export default defineConfig({
  ...base,
  testMatch: 'hedera-individual-live.spec.ts',
  timeout: 180_000,
  retries: 0,
  projects: [base.projects![0]!],
  use: { ...base.use, trace: 'off', screenshot: 'off', video: 'off' },
  webServer: (Array.isArray(base.webServer) ? base.webServer : []).map(server => ({
    ...server,
    env: { ...server.env, HEDERA_MIRROR_URL: 'https://testnet.mirrornode.hedera.com/api/v1',
      HEDERA_PAYER_ID: '', HEDERA_PAYER_KEY: '' },
  })),
});
