import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * ADR 0025 account recovery, end to end: real browsers (one context per
 * device, each with its own IndexedDB device key) against a real wallet-api
 * with password recovery enabled. Run with playwright.shared.config.ts.
 */
const API = `http://localhost:${process.env.QD_E2E_API_PORT ?? '8080'}`;
const PASSWORD = 'Correct-Horse-42';
// A valid BIP-39 phrase used only by this spec (standard test vector).
const PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow';

async function device(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext();
  return ctx.newPage();
}

/** The signed-in account of a device, as the API sees it. */
async function me(page: Page): Promise<{ status: number; userId?: string }> {
  return page.evaluate(async (api) => {
    const r = await fetch(`${api}/v1/me`, { credentials: 'include', headers: { 'X-QD-Client': 'web' } });
    return { status: r.status, userId: r.ok ? ((await r.json()) as { userId: string }).userId : undefined };
  }, API);
}

async function recoveryStatus(page: Page): Promise<unknown> {
  return page.evaluate(async (api) => {
    const r = await fetch(`${api}/v1/recovery`, { credentials: 'include', headers: { 'X-QD-Client': 'web' } });
    return r.ok ? r.json() : { status: r.status };
  }, API);
}

async function signedInUser(page: Page): Promise<string> {
  let user: string | undefined;
  await expect
    .poll(async () => {
      user = (await me(page)).userId;
      return user;
    }, { timeout: 30_000 })
    .toBeTruthy();
  return user!;
}

async function createWallet(page: Page, username?: string) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Create a new wallet' }).click();
  await page.getByLabel(/cannot recover my recovery phrase/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  if (username) await page.getByLabel('Username (optional)').fill(username);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Write down your recovery phrase' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Tap to reveal/ }).click();
  const words = (await page.locator('ol li span.font-mono').allTextContents()).map((w) => w.trim());
  await page.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm your recovery phrase' })).toBeVisible();
  await expect(page.locator('legend')).toHaveCount(3);
  const legends = await page.locator('legend').allTextContents();
  for (const legend of legends) {
    const n = Number(/#(\d+)/.exec(legend)![1]);
    await page.locator('fieldset', { hasText: legend }).getByRole('button', { name: words[n - 1]!, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('button', { name: 'Open wallet' }).click();
  await expect(page).toHaveURL(/\/home/);
}

async function passwordLogin(page: Page, username: string, password: string) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Log in with password' }).click();
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

async function phraseRestore(page: Page, phrase: string) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Log in with password' }).click();
  await page.getByRole('link', { name: 'Forgot password? Use your recovery phrase' }).click();
  await page.getByLabel('Word 1', { exact: true }).fill(phrase);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Import wallet' }).click();
}

test.describe('account recovery (ADR 0025)', () => {
  test('username + password restore the same account on a new device', async ({ browser }) => {
    const username = `e2e_${Date.now().toString(36)}`;
    const oldDevice = await device(browser);
    await createWallet(oldDevice, username);
    // Password login was turned on for this account while the wallet was created.
    await expect
      .poll(async () => recoveryStatus(oldDevice), { timeout: 60_000 })
      .toMatchObject({ seed: { enrolled: true }, password: { enabled: true, username } });
    const account = await signedInUser(oldDevice);

    const newDevice = await device(browser);
    await passwordLogin(newDevice, username.toUpperCase(), PASSWORD); // usernames are not case-sensitive
    await expect(newDevice.getByRole('heading', { name: 'Your account is back' })).toBeVisible({ timeout: 90_000 });
    await expect(newDevice.getByText('Other devices signed in')).toBeVisible();
    await expect(newDevice.getByRole('checkbox')).toBeChecked(); // sign out the others by default
    await newDevice.getByRole('button', { name: 'Continue' }).click();
    await expect(newDevice).toHaveURL(/\/home/);

    expect(await signedInUser(newDevice)).toBe(account); // the SAME account, not a new one
    await expect.poll(async () => (await me(oldDevice)).status, { timeout: 30_000 }).toBe(401); // the old device was signed out

    // Wrong passwords are refused, create nothing, and lock the username.
    const attacker = await device(browser);
    await passwordLogin(attacker, username, 'Wrong-Password-99');
    await expect(attacker.getByText('Wrong username or password.')).toBeVisible({ timeout: 60_000 });
    await expect(attacker).toHaveURL(/\/onboarding\/login/);
    for (let i = 0; i < 4; i++) {
      await attacker.getByLabel('Password', { exact: true }).fill(`Wrong-Password-${i}x`);
      await attacker.getByRole('button', { name: 'Log in' }).click();
      await expect(attacker.getByRole('button', { name: 'Log in' })).toBeEnabled({ timeout: 60_000 });
    }
    await attacker.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await attacker.getByRole('button', { name: 'Log in' }).click();
    await expect(attacker.getByText(/Too many attempts/)).toBeVisible({ timeout: 60_000 });
    expect((await me(attacker)).status).toBe(401);
  });

  test('the recovery phrase restores the same account on a new device', async ({ browser }) => {
    const first = await device(browser);
    await phraseRestore(first, PHRASE);
    await expect(first.getByRole('button', { name: /^(Open wallet|Continue)$/ })).toBeVisible({ timeout: 90_000 });
    await first.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click();
    await expect(first).toHaveURL(/\/home/);
    const account = await signedInUser(first);

    const second = await device(browser);
    await phraseRestore(second, PHRASE);
    await expect(second.getByRole('heading', { name: 'Your account is back' })).toBeVisible({ timeout: 90_000 });
    await second.getByRole('button', { name: 'Continue' }).click();
    await expect(second).toHaveURL(/\/home/);
    expect(await signedInUser(second)).toBe(account);
  });
});
