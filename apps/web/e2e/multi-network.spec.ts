import { expect, test } from '@playwright/test';

/**
 * Batch 4: the three rollup testnets are selectable and answer through
 * wallet-api's RPC proxy.
 *
 * Two halves, because the two failure modes are different. The selector list is
 * the gate (ADR 0015 + `GET /v1/networks`): a chain appears only if the server
 * has an upstream for it, and a mainnet with no upstream must stay hidden. The
 * live proof comes from the selected network's successful `eth_chainId`,
 * `eth_blockNumber` and `eth_getBalance` responses through the proxy, plus the
 * rendered balance. The simplified home screen deliberately does not display
 * a block number, so a removed diagnostic label must not be the assertion.
 */
const MNEMONIC = 'test test test test test test test test test test test junk';
const PASSWORD = 'Correct-Horse-42';

const SELECTABLE = ['Ethereum Sepolia', 'Base Sepolia', 'Arbitrum Sepolia', 'Polygon Amoy', 'Localhost (Anvil)'];
const NEW_TESTNETS = [
  { name: 'Base Sepolia', chainId: 84532 },
  { name: 'Arbitrum Sepolia', chainId: 421614 },
  { name: 'Polygon Amoy', chainId: 80002 },
];
/**
 * Non-EVM networks are always listed (they use dedicated endpoints, not the
 * EVM-only `GET /v1/networks`; see lib/network-filter.ts). Full accessible-name
 * prefixes, so `Bitcoin BTC` does not also match `Bitcoin Testnet4 BTC`.
 */
const NON_EVM = ['Bitcoin BTC', 'Bitcoin Testnet4 BTC', 'Hedera HBAR', 'Hedera Testnet HBAR'];

/**
 * An option's accessible name is "<chain name> <symbol> · no real value" — the
 * coloured initial is aria-hidden, so it is not part of the name. Anchoring at
 * the start keeps `Base` from matching `Base Sepolia`.
 */
function optionFor(page: import('@playwright/test').Page, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.getByRole('option', { name: new RegExp(`^${escaped}\\s`) });
}

test('offers exactly the proxied chains and reads a live block from each new testnet', async ({ page }) => {
  test.setTimeout(300_000);

  await page.goto('/onboarding/import');
  await page.getByLabel('Word 1', { exact: true }).fill(MNEMONIC);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Import wallet' }).click();
  // ADR 0025: a phrase that already has an account ends on "Your account is back".
  await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 30_000 });

  await page.getByRole('button', { name: /Network: / }).click();
  // The count is the other half of the assertion: every proxied chain is listed
  // and nothing else is, so a mainnet without an upstream cannot leak back in.
  await expect(page.getByRole('option')).toHaveCount(SELECTABLE.length + NON_EVM.length);
  for (const name of SELECTABLE) {
    await expect(optionFor(page, name)).toBeVisible();
  }
  for (const name of NON_EVM) {
    await expect(page.getByRole('option', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  // Close the sheet: while it is open the page behind is inert, so the header
  // trigger is not in the accessibility tree and cannot be clicked again.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('option')).toHaveCount(0);

  for (const { name, chainId } of NEW_TESTNETS) {
    await test.step(`${name}: verified chain, live block and balance`, async () => {
      // Listen before switching, so a fast cached-provider response is not lost.
      // Only successful replies for this exact chain qualify; errors cannot be
      // mistaken for a zero balance, and a prior network cannot satisfy the test.
      const replies = new Map<string, bigint>();
      const observe = async (response: import('@playwright/test').Response) => {
        if (new URL(response.url()).pathname !== `/v1/rpc/evm/${chainId}`) return;
        const request = response.request();
        if (request.method() !== 'POST') return;
        try {
          const { method } = request.postDataJSON() as { method: string };
          if (!['eth_chainId', 'eth_blockNumber', 'eth_getBalance'].includes(method)) return;
          const body = await response.json() as { result?: unknown; error?: unknown };
          if (response.ok() && !body.error && typeof body.result === 'string' && /^0x[0-9a-f]+$/i.test(body.result)) {
            replies.set(method, BigInt(body.result));
          }
        } catch {
          // A failed/non-JSON response is not proof. The polling assertion below
          // names the missing chain operation without exposing provider URLs.
        }
      };
      page.on('response', observe);
      try {
        await page.getByRole('button', { name: /Network: / }).click();
        await optionFor(page, name).click();
        const balance = page.getByRole('region', { name: `Balance on ${name}`, exact: true });
        await expect(balance).toBeVisible({ timeout: 30_000 });
        await expect.poll(() => replies.get('eth_chainId') === BigInt(chainId), {
          message: `${name}: proxy must confirm the expected chain ID`, timeout: 60_000,
        }).toBe(true);
        await expect.poll(() => (replies.get('eth_blockNumber') ?? 0n) > 0n, {
          message: `${name}: proxy must return a positive live block height`, timeout: 60_000,
        }).toBe(true);
        await expect.poll(() => replies.has('eth_getBalance'), {
          message: `${name}: proxy must return a valid native balance`, timeout: 60_000,
        }).toBe(true);
        await expect(balance).not.toContainText(/Loading balance|Unable to load|Wrong network|Can't reach/i);
        await expect(page.getByText(/no upstream|unreachable|Can.t reach/i)).toHaveCount(0);
      } finally {
        page.off('response', observe);
      }
    });
  }

  await page.screenshot({ path: 'test-results/screens/multi-network.png', fullPage: false });
});
