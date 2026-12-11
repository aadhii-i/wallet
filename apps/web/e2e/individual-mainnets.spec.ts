import { test, expect, type Page } from '@playwright/test';
import { HDKeyring } from '@qd/wallet-core';

test.skip(process.env.QD_MAINNET_E2E !== '1', 'Use the isolated mainnet configuration');
// Published BIP-39 fixture. All public network traffic is intercepted below.
const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
async function importWallet(page: Page) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'I have a recovery phrase' }).click();
  await page.getByLabel('Word 1', { exact: true }).fill(phrase);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('New password', { exact: true }).fill('Correct-Horse-42');
  await page.getByLabel('Confirm password').fill('Correct-Horse-42');
  await page.getByRole('button', { name: 'Import wallet' }).click();
  await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 60000 });
}
async function select(page: Page, name: RegExp) {
  await page.getByRole('button', { name: /^Network: .*Change network$/ }).click();
  await page.getByRole('option', { name }).click();
}

test('individual mainnets: selection, receive addresses and isolated Hedera account links', async ({
  page,
}) => {
  const keys = await HDKeyring.fromMnemonic(phrase);
  const publicKey = keys.hederaPublicKey(0);
  const evmAddress = keys.evmAddress(0);
  keys.lock();
  const registrations: string[] = [];
  let invalidOwnership = false;
  // No public requests, including SDK gRPC or broadcasts, can leave this fixture.
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const answer = (data: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.pathname === '/v1/networks')
      return answer({
        networks: [
          { id: 'eth-mainnet' },
          { id: 'base' },
          { id: 'arbitrum' },
          { id: 'polygon' },
          { id: 'sepolia' },
        ],
      });
    if (url.pathname.startsWith('/v1/rpc/')) {
      const body = route.request().postDataJSON();
      const responses = (Array.isArray(body) ? body : [body]).map(
        (request: { id: number; method: string }) => ({
          jsonrpc: '2.0',
          id: request.id,
          result: request.method === 'eth_getBalance' ? '0xde0b6b3a7640000' : '0x0',
        }),
      );
      return answer(Array.isArray(body) ? responses : responses[0]);
    }
    if (url.pathname.startsWith('/v1/hedera/')) {
      const chain = url.pathname.split('/')[3];
      const accountId = decodeURIComponent(url.pathname.split('/')[5]!);
      if (url.pathname.endsWith('/info'))
        return answer({
          accountId,
          network: chain,
          tinybars: '1000000000',
          balanceTimestamp: '1700000000.000000001',
          deleted: false,
          receiverSignatureRequired: false,
          key: {
            type: 'ECDSA_SECP256K1',
            key: invalidOwnership ? '02' + '11'.repeat(32) : publicKey,
          },
        });
      if (url.pathname.endsWith('/balance'))
        return answer({ accountId, tinybars: '1000000000', hbar: '10.00000000' });
      if (url.pathname.endsWith('/history')) return answer({ items: [] });
    }
    if (url.pathname.endsWith('/addresses') && route.request().method() === 'PUT') {
      const data = route.request().postDataJSON();
      if (data.networkFamily === 'hedera') {
        registrations.push(data.network);
        return answer({ id: 'fixture-address', ...data });
      }
    }
    if (url.hostname.endsWith('mirrornode.hedera.com')) {
      const accountId = url.pathname.split('/').pop();
      if (accountId?.startsWith('0x')) return route.fulfill({ status: 404, json: {} });
      return answer({
        account: accountId,
        deleted: false,
        key: { _type: 'ECDSA_SECP256K1', key: publicKey },
      });
    }
    if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return route.abort();
    return route.continue();
  });
  await importWallet(page);
  for (const network of [
    /^Ethereum ETH$/,
    /^Base ETH$/,
    /^Arbitrum One ETH$/,
    /^Polygon PoS POL$/,
  ]) {
    await select(page, network);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(
      page.getByRole('img', { name: `QR code for ${evmAddress}`, exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
  }
  await select(page, /^Hedera HBAR$/);
  await expect(page.getByRole('region', { name: 'Hedera account setup' })).toBeVisible();
  await page.getByRole('button', { name: 'Show receive address', exact: true }).click();
  await page.getByText('Link an existing account', { exact: true }).click();
  await page.getByPlaceholder('0.0.12345', { exact: true }).fill('0.0.123');
  await page.getByRole('button', { name: 'Verify and link', exact: true }).click();
  await expect(page.getByRole('img', { name: 'QR code for 0.0.123', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Hedera account setup' })).toHaveCount(0);
  await select(page, /^Hedera Testnet/);
  await expect(page.getByRole('region', { name: 'Hedera account setup' })).toBeVisible();
  await page.getByRole('button', { name: 'Show receive address', exact: true }).click();
  await page.getByText('Link an existing account', { exact: true }).click();
  await page.getByPlaceholder('0.0.12345', { exact: true }).fill('0.0.456');
  await page.getByRole('button', { name: 'Verify and link', exact: true }).click();
  await expect(page.getByRole('img', { name: 'QR code for 0.0.456', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await select(page, /^Hedera HBAR$/);
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByRole('img', { name: 'QR code for 0.0.123', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Hedera account setup' })).toHaveCount(0);
  expect(registrations).toEqual(['mainnet', 'testnet']);
  await page.getByRole('link', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Hedera Mainnet · real HBAR', { exact: true })).toBeVisible();
  await page.getByLabel('Recipient Account ID or receive address', { exact: true }).fill('0.0.789');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('Amount in HBAR', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Review', exact: true })).toBeVisible();
  await expect(page.getByText('0.0.123', { exact: true })).toBeVisible();
  await expect(page.getByText('0.0.789', { exact: true })).toBeVisible();
  // Stop at review. No confirmation, signing or submission is requested.
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // A provider key mismatch must remove the previously cached receiving QR.
  invalidOwnership = true;
  await select(page, /^Hedera Testnet/);
  await select(page, /^Hedera HBAR$/);
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await expect(page.getByText(/The mainnet connection, account ownership/)).toBeVisible();
  await expect(page.getByRole('img', { name: /^QR code for/ })).toHaveCount(0);
});
