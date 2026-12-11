import { expect, test, type Page } from '@playwright/test';
import { AccountId, Client, Hbar, PrivateKey, TransferTransaction } from '@hashgraph/sdk';
import { hederaEvmAlias, hederaRecipientId } from '@qd/hedera';
import { HDKeyring } from '@qd/wallet-core';

const mirror = 'https://testnet.mirrornode.hedera.com/api/v1';
const password = 'Disposable-Local-Wallet-42';
const mode = process.env.HEDERA_BROWSER_MODE;

async function selectTestnet(page: Page) {
  await page.getByRole('button', { name: /^Network: .*Change network$/ }).click();
  await page.getByRole('option', { name: /^Hedera Testnet/ }).click();
}

async function createWallet(page: Page) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Create a new wallet' }).click();
  await page.getByLabel(/must keep my recovery phrase/).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create wallet' }).click();
  await expect(page.getByRole('heading', { name: 'Write down your recovery phrase' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: /Tap to reveal/ }).click();
  const words = (await page.locator('ol li span.font-mono').allTextContents()).map(word => word.trim());
  await page.getByRole('button', { name: 'I wrote it down' }).click();
  await expect(page.locator('legend')).toHaveCount(3);
  for (const legend of await page.locator('legend').allTextContents()) {
    const position = Number(/#(\d+)/.exec(legend)![1]);
    await page.locator('fieldset', { hasText: legend }).getByRole('button', { name: words[position - 1]!, exact: true }).click();
  }
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByRole('button', { name: 'Open wallet' }).click();
  return words.join(' ');
}

async function account(id: string) {
  const response = await fetch(`${mirror}/accounts/${id}`, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Testnet account lookup returned ${response.status}`);
  return response.json();
}

async function consensusTransfer(id: string) {
  const mirrorId = id.replace('@', '-').replace(/\.(\d+)$/, '-$1');
  const response = await fetch(`${mirror}/transactions/${mirrorId}`, {
    redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Testnet transaction lookup returned ${response.status}`);
  const { transactions } = await response.json();
  return transactions.find((entry: { name: string }) => entry.name === 'CRYPTOTRANSFER');
}

async function recoverWallet(page: Page, phrase: string) {
  try {
    await page.goto('/onboarding/import');
    await page.getByLabel('Word 1', { exact: true }).fill(phrase);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('New password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password').fill(password);
    await page.getByRole('button', { name: 'Import wallet' }).click();
    await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 60_000 });
  } catch {
    throw new Error('Disposable browser wallet recovery did not reach the wallet home');
  }
}

test.skip(mode !== 'preview' && mode !== 'submit', 'Select the isolated Hedera browser mode explicitly');

test(`individual Hedera browser journey (${mode ?? 'disabled'})`, async ({ page, browser, baseURL }) => {
  const phrase = await createWallet(page);
  const hd = await HDKeyring.fromMnemonic(phrase);
  const publicKey = hd.hederaPublicKey(0);
  const alias = hederaEvmAlias(publicKey);
  hd.lock();
  await selectTestnet(page);
  await page.getByRole('button', { name: 'Show receive address' }).click();
  await expect(page.getByRole('img', { name: `QR code for ${alias}` })).toBeVisible();
  await expect(page.getByText(/^Awaiting funding/)).toBeVisible();
  await expect(page.getByPlaceholder('Payer private key')).toHaveCount(0);
  if (mode === 'preview') {
    const recovery = await browser.newContext({ baseURL });
    try {
      const restored = await recovery.newPage();
      await recoverWallet(restored, phrase);
      await selectTestnet(restored);
      await restored.getByRole('button', { name: 'Show receive address' }).click();
      await expect(restored.getByRole('img', { name: `QR code for ${alias}` })).toBeVisible();
      await expect(restored.getByText(/^Awaiting funding/)).toBeVisible();
    } finally {
      await recovery.close();
    }
    return;
  }

  const payerId = process.env.HEDERA_PAYER_ID ?? '';
  const raw = (process.env.HEDERA_PAYER_KEY ?? '').replace(/^0x/i, '');
  if (!/^0\.0\.[1-9]\d*$/.test(payerId) || !/^[a-f0-9]{64}$/i.test(raw))
    throw new Error('Disposable testnet payer configuration is missing or malformed');
  const payer = PrivateKey.fromStringECDSA(raw);
  const payerBefore = await account(payerId);
  if (payerBefore.key?.key !== payer.publicKey.toStringRaw() || BigInt(payerBefore.balance.balance) < 300_000_000n)
    throw new Error('The testnet payer identity or balance could not be verified');
  const client = Client.forTestnet().setOperator(AccountId.fromString(payerId), payer).setMaxAttempts(1);
  try {
    const funding = await new TransferTransaction().addHbarTransfer(payerId, new Hbar(-1))
      .addHbarTransfer(hederaRecipientId(alias), new Hbar(1)).setMaxTransactionFee(new Hbar(2))
      .execute(client);
    console.log('Testnet funding ID', funding.transactionId.toString());
    expect((await funding.getReceipt(client)).status.toString()).toBe('SUCCESS');
    await expect(page.getByText(/^Funding confirmed · 0\.0\./)).toBeVisible({ timeout: 40_000 });
    const hollow = await account(alias);
    expect(hollow.key).toBeNull();
    await expect.poll(async () => (await account(alias)).balance?.balance).toBe(100_000_000);
    const fundingId = funding.transactionId.toString();
    await expect.poll(async () => (await consensusTransfer(fundingId))?.result).toBe('SUCCESS');
    const fundingRecord = await consensusTransfer(fundingId);
    const payerFundedBalance = payerBefore.balance.balance - 100_000_000 - fundingRecord.charged_tx_fee;
    await expect.poll(async () => (await account(payerId)).balance?.balance).toBe(payerFundedBalance);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('link', { name: 'Send', exact: true }).click();
    await page.getByLabel('Recipient Account ID or receive address').fill(payerId);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Amount in HBAR').fill('0.1');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Transaction confirmed' })).toBeVisible({ timeout: 60_000 });
    const outgoingId = (await page.getByText(/^0\.0\.\d+@\d+\.\d+$/).textContent())!.trim();
    console.log('Testnet outgoing ID', outgoingId);
    await expect.poll(async () => (await account(alias)).key?.key, { timeout: 30_000 }).toBe(publicKey);
    await expect.poll(async () => (await account(payerId)).balance.balance, { timeout: 30_000 })
      .toBe(payerFundedBalance + 10_000_000);
    await expect.poll(async () => (await consensusTransfer(outgoingId))?.result).toBe('SUCCESS');
    const transfer = await consensusTransfer(outgoingId);
    const remaining = 90_000_000 - transfer.charged_tx_fee;
    await expect.poll(async () => (await account(alias)).balance.balance).toBe(remaining);
    await page.goto('/activity');
    await expect(page.getByText(/0\.1\b/).first()).toBeVisible({ timeout: 30_000 });

    const recovery = await browser.newContext({ baseURL });
    try {
      const restored = await recovery.newPage();
      await recoverWallet(restored, phrase);
      await selectTestnet(restored);
      await restored.getByRole('button', { name: 'Receive', exact: true }).click();
      await expect(restored.getByRole('img', { name: `QR code for ${alias}` })).toBeVisible();
      await expect(restored.getByText(`Account active · ${hollow.account}`)).toBeVisible();
      expect((await account(alias)).balance.balance).toBe(remaining);
    } finally {
      await recovery.close();
    }
  } finally {
    client.close();
  }
});
