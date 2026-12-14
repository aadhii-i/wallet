import { openSharedTask } from './shared-navigation';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * ADR 0027: three independent users create a 2-of-3 Threshold Raccoon key by
 * distributed key generation: nobody deals, every browser adds its piece in
 * its own key worker, and the API verifies a trial signature before the key
 * becomes active. Run with `make e2e-shared` (the API runs with ENABLE_DKG=true).
 */

const PASSWORD = 'Correct-Horse-42';
const WALLET_NAME = 'DKG vault';

async function createLocalWallet(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create a new wallet' }).click();
  await page.getByLabel(/must keep my recovery phrase/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Write down your recovery phrase' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Tap to reveal/ }).click();
  const words = (await page.locator('ol li span.font-mono').allTextContents()).map((w) => w.trim());
  await page.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm your recovery phrase' })).toBeVisible();
  await expect(page.locator('legend')).toHaveCount(3);
  for (const legend of await page.locator('legend').allTextContents()) {
    const n = Number(/#(\d+)/.exec(legend)![1]);
    await page.locator('fieldset', { hasText: legend }).getByRole('button', { name: words[n - 1]!, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your wallet is ready' })).toBeVisible();
  await page.getByRole('button', { name: 'Open wallet' }).click();
  await expect(page).toHaveURL(/\/home/);
}

async function newParticipant(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await createLocalWallet(page);
  await page.getByRole('navigation', { name: 'Wallet type' }).getByRole('link', { name: 'Shared Wallet', exact: true }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Shared wallets', level: 1 })).toBeVisible();
  return page;
}

const keyCard = (page: Page) => page.getByRole('region', { name: 'Group signing security' });

test('three members create a 2-of-3 key together; no device deals', async ({ browser }) => {
  const p1 = await newParticipant(browser);
  const create = p1.getByRole('form', { name: 'Create shared wallet' });
  await create.getByLabel('Wallet name').fill(WALLET_NAME);
  await create.getByLabel('Your display name').fill('P1');
  await create.getByRole('button', { name: 'Create shared wallet' }).click();
  await expect(p1.getByRole('heading', { name: WALLET_NAME })).toBeVisible();

  await openSharedTask(p1, 'sw-participants');
  const codes: string[] = [];
  for (const label of ['P2', 'P3']) {
    await p1.getByLabel('Invitation label').fill(label);
    await p1.getByRole('button', { name: 'Invite participant' }).click();
    codes.push((await p1.getByLabel('Invitation code', { exact: true }).textContent())?.trim() ?? '');
    await p1.getByRole('button', { name: 'Done' }).click();
  }
  const others: Page[] = [];
  for (const [i, code] of codes.entries()) {
    const page = await newParticipant(browser);
    const join = page.getByRole('form', { name: 'Join with invitation code' });
    await join.getByLabel('Invitation code', { exact: true }).fill(code);
    await join.getByLabel('Your display name').fill(`P${i + 2}`);
    await join.getByRole('button', { name: 'Preview invitation' }).click();
    await join.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(page.getByRole('heading', { name: WALLET_NAME })).toBeVisible();
    others.push(page);
  }
  const all = [p1, ...others];
  for (const page of all) await openSharedTask(page, 'sw-setup');

  // The owner chooses distributed key generation (opt-in while the protocol awaits review).
  const card1 = keyCard(p1);
  await card1.getByLabel(/Each member creates part of the key/).check();
  await card1.getByRole('button', { name: 'Start security setup' }).click();
  for (const page of all) {
    const card = keyCard(page);
    await expect(card.getByText('Status: Key generation in progress')).toBeVisible();
    await expect(card.getByText(/each member creates part of the key/)).toBeVisible();
    await expect(card.getByRole('button', { name: 'Generate and distribute shares' })).toHaveCount(0);
    await card.getByLabel('Wallet password').fill(PASSWORD);
    await card.getByRole('button', { name: 'Unlock key-share storage' }).click();
    const take = card.getByRole('button', { name: 'Take part in creating the key' });
    if (page !== p1) await take.click();
    await expect(take).toHaveCount(0);
  }

  // Every browser advances on its own; the key becomes active only after the trial signature.
  const fingerprints: string[] = [];
  for (const [i, page] of all.entries()) {
    const card = keyCard(page);
    await expect(card.getByText('Status: Key initialized')).toBeVisible({ timeout: 180_000 });
    await expect(card.getByText(`This device holds share #${i + 1}.`)).toBeVisible();
    fingerprints.push((await card.getByText(/^Key fingerprint:/).textContent()) ?? '');
  }
  expect(new Set(fingerprints).size).toBe(1);
});
