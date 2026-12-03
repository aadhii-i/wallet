import { defineConfig, devices } from '@playwright/test';
import sharedConfig from './playwright.shared.config';

/** Individual-wallet regression against disposable local services only.
 * Build with NEXT_PUBLIC_API_URL=http://localhost:8183 (or QD_E2E_API_PORT).
 * Never reuses the developer's Anvil on 8545 or a real wallet database.
 */
const apiPort = process.env.QD_E2E_API_PORT ?? '8183';
const anvilPort = process.env.QD_E2E_ANVIL_PORT ?? '8547';
process.env.ANVIL_RPC_URL = `http://127.0.0.1:${anvilPort}`;
process.env.E2E_API_URL = `http://localhost:${apiPort}`;
const servers = Array.isArray(sharedConfig.webServer) ? sharedConfig.webServer : [];
export default defineConfig({
  ...sharedConfig,
  testMatch: 'wallet.spec.ts',
  timeout: 120_000,
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: servers.map((server, index) => ({
    ...server,
    ...(index === 0 ? { command: server.command!.replace('--chain-id 11155111', '--chain-id 31337') } : {}),
    ...(index === 2 ? { url: `http://localhost:${apiPort}/healthz` } : {}),
    env: {
      ...server.env,
      ...(index === 1 ? {
        NEXT_PUBLIC_API_URL: `http://localhost:${apiPort}`,
        EXTRA_CONNECT_SRC: `http://127.0.0.1:${anvilPort} http://localhost:${anvilPort}`,
      } : {}),
      ...(index === 2 ? {
        HTTP_ADDR: `:${apiPort}`,
        METRICS_ADDR: `:${Number(apiPort) + 1010}`,
        ENABLE_SHARED_WALLETS: 'false',
        ENABLE_PASSWORD_RECOVERY: 'false',
        ENABLE_LOCAL_NETWORKS: 'true',
        EVM_RPC_11155111: '',
        EVM_RPC_31337: `anvil=http://127.0.0.1:${anvilPort}`,
      } : {}),
    },
  })),
});
