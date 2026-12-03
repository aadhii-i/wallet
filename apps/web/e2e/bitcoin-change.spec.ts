import { expect, test, type Page, type Route } from '@playwright/test';
import { HDKeyring, bytesToHex, fromHex } from '@qd/wallet-core';
import { Transaction, TEST_NETWORK, NETWORK } from '../../../packages/bitcoin/test/fixtures';
import { scriptPubKeyHex } from '@qd/bitcoin';

test.skip(
  process.env.QD_BITCOIN_E2E !== '1',
  'Use the isolated Bitcoin configuration and matching production build',
);
const phrase =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'Correct-Horse-42';

async function importWallet(page: Page) {
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Log in with password' }).click();
  await page.getByRole('link', { name: 'Forgot password? Use your recovery phrase' }).click();
  await page.getByLabel('Word 1', { exact: true }).fill(phrase);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByLabel('New password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Import wallet' }).click();
  await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 60000 });
}

async function selectBitcoin(page: Page, chain: 'mainnet' | 'testnet4') {
  await page.getByRole('button', { name: /^Network: .*Change network$/ }).click();
  await page
    .getByRole('option', {
      name: chain === 'mainnet' ? /^Bitcoin BTC$/ : /Bitcoin Testnet4/,
    })
    .click();
}

// Every Bitcoin response is intercepted. These are simulated chain workflows,
// including mainnet-format keys; they never connect to a public Bitcoin node.
for (const chain of ['mainnet', 'testnet4'] as const)
  for (const addressType of ['p2wpkh', 'p2tr'] as const)
    test(`${chain} ${addressType}: receive, interrupted submission, phrase recovery and change spending`, async ({
      page,
      browser,
    }, testInfo) => {
      const network = chain === 'mainnet' ? NETWORK : TEST_NETWORK;
      const confirmations = chain === 'mainnet' ? 6 : 3;
      const interrupted = true;
      const keys = await HDKeyring.fromMnemonic(phrase);
      const from = keys.btcAddress(0, addressType, chain),
        to = keys.btcAddress(8, addressType, chain);
      const funding = new Transaction({ allowUnknownInputs: true });
      funding.addInput({ txid: '11'.repeat(32), index: 0 });
      funding.addOutputAddress(from, 100000n, network);
      funding.updateInput(0, { finalScriptSig: new Uint8Array([0]) });
      const raw = new Map([[funding.id, bytesToHex(funding.toBytes(true, false))]]);
      type Coin = {
        txid: string;
        vout: number;
        value: string;
        scriptPubKey: string;
        confirmations: number;
        address: string;
      };
      let coins: Coin[] = [
        {
          txid: funding.id,
          vout: 0,
          value: '100000',
          scriptPubKey: scriptPubKeyHex(from),
          confirmations,
          address: from,
        },
      ];
      const details = new Map<
        string,
        {
          txid: string;
          status: string;
          confirmations: number;
          value: string;
          fee: string;
          inputs: { address: string; value: string }[];
          outputs: { address: string; value: string }[];
        }
      >();
      details.set(funding.id, {
        txid: funding.id,
        status: 'confirmed',
        confirmations,
        value: '100000',
        fee: '0',
        inputs: [],
        outputs: [{ address: from, value: '100000' }],
      });
      const submissions: Transaction[] = [];
      let interruptedRaw: string | undefined;
      const handleBitcoin = async (route: Route) => {
        const url = new URL(route.request().url()),
          path = url.pathname;
        const answer = (data: unknown, status = 200) =>
          route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(data),
          });
        if (!path.includes(`/${chain}/`))
          return answer({ code: 'NOT_FOUND', title: 'Not configured', status: 404 }, 404);
        if (path.endsWith('/identity'))
          return answer({
            genesis:
              chain === 'mainnet'
                ? '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f'
                : '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043',
          });
        if (path.endsWith('/fees'))
          return answer({
            fees: {
              live: true,
              capped: false,
              low: 1,
              market: 2,
              aggressive: 3,
              tipHeight: 500,
              quotedAt: new Date().toISOString(),
            },
          });
        const match = /\/address\/([^/]+)\/(used|utxos|history)$/.exec(path);
        if (match) {
          const address = decodeURIComponent(match[1]!);
          if (match[2] === 'used')
            return answer({
              used: [...details.values()].some((t) =>
                [...t.inputs, ...t.outputs].some((o) => o.address === address),
              ),
            });
          if (match[2] === 'utxos')
            return answer({
              utxos: coins.filter((c) => c.address === address),
            });
          return answer({
            items: [...details.values()]
              .filter((t) => [...t.inputs, ...t.outputs].some((o) => o.address === address))
              .map((t) => ({
                hash: t.txid,
                networkId: `btc-${chain}`,
                direction: 'in',
                from: t.inputs[0]?.address ?? '',
                to: address,
                assetId: `btc-${chain}:native`,
                amount: '100000',
                fee: t.fee,
                status: 'confirmed',
                timestamp: new Date().toISOString(),
                flags: [],
              })),
          });
        }
        const lookup = /\/tx\/([0-9a-f]+)(\/raw)?$/.exec(path);
        if (lookup) {
          const id = lookup[1]!;
          return lookup[2]
            ? answer({ raw: raw.get(id) })
            : details.has(id)
              ? answer(details.get(id))
              : answer({ status: 404, code: 'NOT_FOUND' }, 404);
        }
        if (path.endsWith('/broadcast')) {
          const encoded = (route.request().postDataJSON() as { raw: string }).raw;
          if (interrupted && !interruptedRaw) {
            interruptedRaw = encoded;
            return route.abort('failed');
          }
          if (interruptedRaw && submissions.length === 0)
            expect(encoded === interruptedRaw).toBe(true);
          const transaction = Transaction.fromRaw(fromHex(encoded));
          const consumed: Coin[] = [];
          for (let i = 0; i < transaction.inputsLength; i++) {
            const input = transaction.getInput(i),
              id = bytesToHex(input.txid!);
            const found = coins.find((c) => c.txid === id && c.vout === input.index);
            if (!found) return answer({ status: 400, code: 'INVALID_TX' }, 400);
            consumed.push(found);
          }
          coins = coins.filter((c) => !consumed.includes(c));
          const outputs = Array.from({ length: transaction.outputsLength }, (_, i) => ({
            address: transaction.getOutputAddress(i, network)!,
            value: transaction.getOutput(i).amount!.toString(),
          }));
          outputs.forEach((o, vout) =>
            coins.push({
              txid: transaction.id,
              vout,
              value: o.value,
              scriptPubKey: scriptPubKeyHex(o.address),
              confirmations,
              address: o.address,
            }),
          );
          const fee =
            consumed.reduce((n, c) => n + BigInt(c.value), 0n) -
            outputs.reduce((n, o) => n + BigInt(o.value), 0n);
          details.set(transaction.id, {
            txid: transaction.id,
            status: 'confirmed',
            confirmations,
            value: outputs.reduce((n, o) => n + BigInt(o.value), 0n).toString(),
            fee: fee.toString(),
            inputs: consumed.map((c) => ({
              address: c.address,
              value: c.value,
            })),
            outputs,
          });
          raw.set(transaction.id, encoded);
          submissions.push(transaction);
          return answer({ txid: transaction.id });
        }
        return answer({ status: 404, code: 'NOT_FOUND' }, 404);
      };
      await page.route('**/v1/btc/**', handleBitcoin);
      await importWallet(page);
      async function selectAddressType(target: Page) {
        await selectBitcoin(target, chain);
        await target.getByRole('button', { name: 'Receive', exact: true }).click();
        await target
          .getByRole('radio', {
            name: addressType === 'p2tr' ? /Taproot/ : /SegWit/,
          })
          .click();
        await expect(
          target.getByRole('img', { name: `QR code for ${from}`, exact: true }),
        ).toBeVisible();
        await target.getByRole('button', { name: 'Close', exact: true }).click();
      }
      await selectAddressType(page);
      async function send(page: Page, amount: string) {
        await page
          .getByRole('navigation', { name: 'Main' })
          .getByRole('link', { name: 'Home', exact: true })
          .filter({ visible: true })
          .first()
          .click();
        await page.getByRole('link', { name: 'Send', exact: true }).click();
        await page.getByLabel('Recipient address', { exact: true }).fill(to);
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        await page.getByLabel('Amount in BTC').fill(amount);
        await page.getByRole('button', { name: 'Continue', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();
        await page.getByRole('button', { name: 'Confirm', exact: true }).click();
        if (interrupted && submissions.length === 0) {
          await expect(page.getByRole('button', { name: 'Done', exact: true })).toBeEnabled();
          return;
        }
        await expect(
          page.getByText('Transaction confirmed', { exact: true }).first(),
        ).toBeVisible();
      }
      await send(page, '0.0002');
      if (interrupted) {
        expect(submissions).toHaveLength(0);
        await page.reload();
        await page.getByLabel('Password', { exact: true }).fill(password);
        await page.getByRole('button', { name: 'Unlock', exact: true }).click();
        // Wait for unlock and metadata reconciliation to resume the focused send page.
        await expect(page).toHaveURL(/\/send(?:[/?#]|$)/);
        await page.getByRole('button', { name: 'Retry submission', exact: true }).click();
        await expect.poll(() => submissions.length).toBe(1);
      }
      expect(submissions).toHaveLength(1);
      expect(submissions[0]!.getOutputAddress(1, network)).toBe(
        keys.btcChangeAddress(0, 0, addressType, chain),
      );
      // A completely empty profile proves phrase discovery, not just ledger reload.
      const recovered = await browser.newContext({
        ...testInfo.project.use,
        baseURL: new URL(page.url()).origin,
      });
      const restoredPage = await recovered.newPage();
      await restoredPage.route('**/v1/btc/**', handleBitcoin);
      try {
        await importWallet(restoredPage);
        await selectAddressType(restoredPage);
        await send(restoredPage, '0.0001');
        expect(submissions).toHaveLength(2);
        expect(bytesToHex(submissions[1]!.getInput(0).txid!)).toBe(submissions[0]!.id);
        expect(submissions[1]!.getInput(0).index).toBe(1);
        expect(submissions[1]!.getOutputAddress(1, network)).toBe(
          keys.btcChangeAddress(0, 1, addressType, chain),
        );
      } finally {
        await recovered.close();
        keys.lock();
      }
    });

for (const failure of ['not-configured', 'wrong-network', 'fees-unavailable'] as const)
  test(`blocks receiving when mainnet is ${failure}`, async ({ page }) => {
    let broadcasts = 0;
    await page.route('**/v1/btc/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const answer = (data: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify(data),
        });
      if (path.endsWith('/broadcast')) broadcasts++;
      if (failure === 'not-configured') return answer({ code: 'NOT_FOUND', status: 404 }, 404);
      if (path.endsWith('/identity'))
        return answer({
          genesis:
            failure === 'wrong-network'
              ? '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043'
              : '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
        });
      return answer({ code: 'BTC_FEES_UNAVAILABLE', status: 503 }, 503);
    });
    await importWallet(page);
    await selectBitcoin(page, 'mainnet');
    await expect(page.getByText('Bitcoin connection unavailable', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy address', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Receive', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Bitcoin receive unavailable' })).toBeVisible();
    await expect(page.getByRole('img', { name: /^QR code for/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Copy address', exact: true })).toHaveCount(0);
    expect(broadcasts).toBe(0);
  });
