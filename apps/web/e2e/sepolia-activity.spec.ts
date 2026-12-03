import { expect, test } from '@playwright/test';

/**
 * The Activity screen on a chain whose history comes from the backend's history
 * provider (Sepolia/Alchemy), not from the local tracker.
 *
 * Provider items used to reach the UI with `flags: null` because a nil Go slice
 * marshals to JSON null while openapi.yaml declares the array required, and the
 * list dereferences it. That crashed the screen. This test keeps both halves
 * honest: it asserts on the literal response body the server sent, then on the
 * rendered screen.
 */
const MNEMONIC = 'test test test test test test test test test test test junk';
const PASSWORD = 'Correct-Horse-42';

// Needs a Sepolia history provider (Alchemy). In CI that is the optional
// E2E_ALCHEMY_SEPOLIA_URL secret, which sets E2E_SEPOLIA_HISTORY; local runs
// are unchanged.
test.skip(
  !!process.env.CI && !process.env.E2E_SEPOLIA_HISTORY,
  'set the E2E_ALCHEMY_SEPOLIA_URL repository secret to run this in CI',
);

test('renders Ethereum Sepolia history served by wallet-api', async ({ page }) => {
  test.setTimeout(150_000);

  await page.goto('/onboarding/import');
  await page.getByLabel('Word 1', { exact: true }).fill(MNEMONIC);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Import wallet' }).click();
  // ADR 0025: a phrase that already has an account ends on "Your account is back".
  await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 30_000 });

  // Switch to the chain with a real history provider.
  await page.getByRole('button', { name: /Network: / }).click();
  await page.getByRole('option', { name: /Ethereum Sepolia/ }).click();

  // Pick the account that holds Sepolia history: m/44'/60'/0'/0/1 of the Anvil
  // test phrase is 0x7099…79C8, which the Alchemy faucet funded, so its transfers
  // come from the backend's history provider rather than the local tracker.
  // Account discovery on the new network has to find it first, hence the long wait.
  await page.getByRole('button', { name: /Account: / }).click();
  const funded = page.getByRole('dialog', { name: 'Accounts' }).getByRole('button', { name: /0x7099/ }).first();
  await expect(funded).toBeVisible({ timeout: 60_000 });
  await funded.click();
  await page.keyboard.press('Escape');

  await expect(page.getByRole('region', { name: /^Balance on / })).toContainText('SepoliaETH', { timeout: 40_000 });

  type ActivityBody = { url: string; status: number; items: Array<{ flags?: unknown }>; historyUnavailable: boolean };
  const bodies: ActivityBody[] = [];
  page.on('response', async (res) => {
    if (!res.url().includes('/activity?')) return;
    const json = (await res.json().catch(() => null)) as { items?: ActivityBody['items']; historyUnavailable?: boolean } | null;
    bodies.push({ url: res.url(), status: res.status(), items: json?.items ?? [], historyUnavailable: json?.historyUnavailable === true });
  });

  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible({ timeout: 40_000 });

  // Switching accounts aborts the previous query, and an aborted upstream fetch
  // answers 200 with nothing in it, so wait for a body that actually carried
  // history rather than the first response to arrive. A body flagged
  // historyUnavailable means wallet-api's history provider (Alchemy) failed,
  // e.g. over its quota: the poll then reports that, not just "no items".
  await expect
    .poll(
      () =>
        bodies.some((b) => b.items.length > 0)
          ? 'history received'
          : bodies.some((b) => b.historyUnavailable)
            ? 'history provider failed (see wallet-api log "activity: history provider failed"; in CI check the E2E_ALCHEMY_SEPOLIA_URL key and its quota)'
            : 'waiting',
      { timeout: 60_000, message: 'Sepolia activity from the history provider' },
    )
    .toBe('history received');

  for (const body of bodies.filter((b) => b.items.length > 0)) {
    for (const item of body.items) {
      expect(Array.isArray(item.flags), `flags must serialise as an array, got ${JSON.stringify(item.flags)}`).toBe(true);
    }
  }

  // The screen itself: no error boundary, and the transfers are listed.
  await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
  await expect(page.locator('main').first()).toContainText(/ETH|USDC|Sent|Received|Send/i);
  await page.screenshot({ path: 'test-results/screens/sepolia-activity.png', fullPage: false });
});
