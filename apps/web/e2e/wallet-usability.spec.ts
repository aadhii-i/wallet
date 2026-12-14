import { expect, test, type Page } from '@playwright/test';
import { generateMnemonic } from '@qd/wallet-core';

test.skip(process.env.QD_UI_E2E !== '1', 'Use the isolated usability configuration');
// Published test phrase only. RPC responses are simulated; submission is blocked.
const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'Correct-Horse-42';
async function openWallet(page: Page) {
  await page.route('**/v1/networks', (route) =>
    route.fulfill({ json: { networks: [{ id: 'eth-mainnet' }, { id: 'sepolia' }] } }),
  );
  await page.route('**/v1/rpc/**', async (route) => {
    const body = route.request().postDataJSON();
    const values: Record<string, unknown> = {
      eth_chainId: '0x1',
      eth_getBalance: '0x1bc16d674ec8000',
      eth_call: '0x' + '0'.repeat(64),
      eth_blockNumber: '0x100',
      eth_getCode: '0x',
      eth_estimateGas: '0x5208',
      eth_getTransactionCount: '0x0',
      eth_feeHistory: {
        oldestBlock: '0x1',
        baseFeePerGas: ['0x3b9aca00', '0x3b9aca00'],
        gasUsedRatio: [0.5],
        reward: [['0x3b9aca00', '0x3b9aca00', '0x3b9aca00']],
      },
    };
    const responses = (Array.isArray(body) ? body : [body]).map(
      (request: { id: number; method: string }) => {
        if (request.method === 'eth_sendRawTransaction')
          throw new Error('Public submission is forbidden in this fixture');
        return { jsonrpc: '2.0', id: request.id, result: values[request.method] ?? '0x0' };
      },
    );
    await route.fulfill({ json: Array.isArray(body) ? responses : responses[0] });
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.goto('/onboarding/import');
  await page.getByLabel('Word 1', { exact: true }).fill(generateMnemonic());
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Import wallet' }).click();
  await page.getByRole('heading', { name: 'Your wallet is ready' }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Open wallet' }).click();
  await page.getByRole('button', { name: /Network: / }).click();
  await page.getByRole('option', { name: /^Ethereum ETH$/ }).click();
}
async function navigate(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name, exact: true })
    .filter({ visible: true })
    .first()
    .click();
}

test('asset inspection, focused payment review, desktop space and Hedera guidance', async ({
  page,
}, info) => {
  await openWallet(page);
  await expect(page.getByText('Balance on Ethereum', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Swap', exact: true })).toHaveCount(0);
  if (info.project.name === 'desktop')
    expect((await page.locator('main').boundingBox())!.width).toBeGreaterThan(900);
  await navigate(page, 'Assets');
  const manager = page.getByText('Manage ERC-20 tokens and allowances', { exact: true });
  await manager.click();
  await expect(page.getByLabel('Token contract on Ethereum')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review import', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await manager.click();
  await page
    .getByRole('button')
    .filter({ has: page.getByText('Ether', { exact: true }) })
    .click();
  await expect(page.getByRole('dialog', { name: 'Ether', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/assets');
  await page.getByRole('dialog').getByRole('link', { name: 'Send', exact: true }).click();
  await page.getByLabel('Recipient address').fill('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Amount in ETH').fill('0.01');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true });
  await expect(confirm).toBeEnabled();
  await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toHaveCount(0);
  await confirm.scrollIntoViewIfNeeded();
  await expect(confirm).toBeInViewport();
  expect(
    await confirm.evaluate((button) => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('payment-review.png') });
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  await page.getByRole('button', { name: /Network: / }).click();
  let funded = false;
  await page.route(/^https:\/\/testnet\.mirrornode\.hedera\.com\/api\/v1\/accounts\//, (route) => {
    const address = new URL(route.request().url()).pathname.split('/').pop();
    if (!funded || !address?.startsWith('0x')) return route.fulfill({ status: 404, json: {} });
    return route.fulfill({
      json: { account: '0.0.1234', evm_address: address, deleted: false, key: null },
    });
  });
  await page.getByRole('option', { name: /^Hedera Testnet/ }).click();
  await expect(page.getByRole('region', { name: 'Hedera account setup' })).toBeVisible();
  await page.getByRole('button', { name: 'Show receive address', exact: true }).click();
  await expect(page.getByRole('img', { name: /^QR code for 0x[0-9a-f]{40}$/ })).toBeVisible();
  await expect(page.getByText(/^Awaiting funding/)).toBeVisible();
  await expect(page.getByPlaceholder('Payer private key', { exact: true })).toHaveCount(0);
  funded = true;
  await expect(page.getByText(/^Funding confirmed · 0\.0\.1234/)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await navigate(page, 'Settings');
  await expect(page.getByRole('link', { name: /Password, backups & devices/ })).toBeVisible();
  await expect(page.getByText(/RELAYER_PRIVATE_KEY|Not proxied by wallet-api/)).toHaveCount(0);
});

test('shared setup explains outgoing approvals and prevents unsafe removal', async ({
  page,
}, info) => {
  await openWallet(page);
  await page
    .getByRole('navigation', { name: 'Wallet type' })
    .getByRole('link', { name: 'Shared Wallet', exact: true })
    .click();
  const create = page.getByRole('form', { name: 'Create shared wallet' });
  await create.getByLabel('Wallet name').fill('Usability fixture');
  await create.getByLabel('Your display name').fill('Alex');
  await create.getByRole('button', { name: 'Create shared wallet', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Shared wallet setup checklist' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Send with approvals', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Send with approvals', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Payments awaiting approval', exact: true }),
  ).toBeVisible();
  await navigate(page, 'Settings');
  await page.getByRole('button', { name: 'Remove wallet from this device', exact: true }).click();
  await expect(
    page.getByText('Keep this device for signing and recovery', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove wallet', exact: true })).toBeDisabled();
  await expect(page.getByText(/this removal check has not verified/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('shared-removal-guard.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page
    .getByRole('navigation', { name: 'Wallet type' })
    .getByRole('link', { name: 'Individual Wallet', exact: true })
    .click();
  await page.getByRole('button', { name: 'Wallet menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Lock wallet', exact: true }).click();
  await page
    .getByRole('button', { name: 'Forgot password? Restore with recovery phrase', exact: true })
    .click();
  await expect(
    page.getByText('Keep this device for signing and recovery', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove wallet and restore', exact: true }),
  ).toBeDisabled();
});

test('removal fails closed offline and the worker protects saved records', async ({ page }) => {
  await openWallet(page);
  await navigate(page, 'Settings');
  await page.route('**/v1/shared-wallets', (route) =>
    route.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } }),
  );
  await page.getByRole('button', { name: 'Remove wallet from this device', exact: true }).click();
  await expect(page.getByText(/Removal is blocked because recovery safety/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove wallet', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.unroute('**/v1/shared-wallets');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('qd-shares', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result,
          tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ fixture: 'protected-public-metadata' }, 'review-fixture');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
      };
    });
  });
  const workerUrl = page
    .workers()
    .find((worker) => worker.url().includes('_next/'))!
    .url();
  const result = await page.evaluate(
    async ({ url }) => {
      const worker = new Worker(url);
      let sequence = 0;
      const call = (op: string, args?: unknown) =>
        new Promise<{ ok: boolean; error?: { code: string } }>((resolve, reject) => {
          const id = ++sequence;
          const timer = setTimeout(() => reject(new Error('Worker timed out')), 30000);
          worker.onmessage = (event) => {
            if (event.data.id === id) {
              clearTimeout(timer);
              resolve(event.data);
            }
          };
          worker.onerror = (event) => reject(new Error('Fixture worker failed: ' + event.message));
          worker.postMessage({ id, op, args });
        });
      try {
        return await call('wipe');
      } finally {
        worker.terminate();
      }
    },
    { url: workerUrl },
  );
  expect(result).toMatchObject({ ok: false, error: { code: 'REMOVAL_UNSAFE' } });
  await page.getByRole('button', { name: 'Remove wallet from this device', exact: true }).click();
  await expect(
    page.getByText('Keep this device for signing and recovery', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove wallet', exact: true })).toBeDisabled();
});

test('a clean individual fixture can still be removed after explicit recovery acknowledgement', async ({
  page,
}) => {
  await openWallet(page);
  await navigate(page, 'Settings');
  await page.getByRole('button', { name: 'Remove wallet from this device', exact: true }).click();
  const acknowledgement = page.getByLabel(
    'I have my recovery phrase stored safely and understand what will be deleted.',
    { exact: true },
  );
  await expect(acknowledgement).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Remove wallet', exact: true })).toBeDisabled();
  await acknowledgement.check();
  await page.getByLabel('Type REMOVE to confirm').fill('REMOVE');
  await page.getByRole('button', { name: 'Remove wallet', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Your keys. Your call.', exact: true }),
  ).toBeVisible();
});

test('a locked clean individual fixture can start phrase restoration safely', async ({ page }) => {
  await openWallet(page);
  await page.getByRole('button', { name: 'Wallet menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Lock wallet', exact: true }).click();
  await page
    .getByRole('button', { name: 'Forgot password? Restore with recovery phrase', exact: true })
    .click();
  const acknowledgement = page.getByLabel(
    'I have my recovery phrase stored safely and understand what will be deleted.',
    { exact: true },
  );
  await expect(acknowledgement).toBeEnabled();
  await acknowledgement.check();
  await page.getByLabel('Type RESTORE to confirm').fill('RESTORE');
  await page.getByRole('button', { name: 'Remove wallet and restore', exact: true }).click();
  await expect(page.getByLabel('Word 1', { exact: true })).toBeVisible();
});
