import { defineConfig } from '@playwright/test';
import bitcoinConfig from './playwright.bitcoin.config';

process.env.QD_MAINNET_E2E = '1';
export default defineConfig({
  ...bitcoinConfig,
  testMatch: 'individual-mainnets.spec.ts',
});
