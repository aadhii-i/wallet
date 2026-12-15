import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { keccak256, parseTransaction, recoverTransactionAddress, recoverMessageAddress } from 'viem';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ baseURL: 'http://localhost:3000' });
  let raw;
  let balance = '0xde0b6b3a7640000';
  let chainId = '0xaa36a7';
  const recipient = '0x2222222222222222222222222222222222222222';
  await page.route('**/*', route => ['http://localhost:3000','http://127.0.0.1:5174'].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  await page.route('**/v1/rpc/**', async route => {
    const body = route.request().postDataJSON();
    const results = {
      eth_chainId: chainId, eth_blockNumber: '0x10', eth_getCode: '0x',
      eth_estimateGas: '0x5208', eth_getBalance: balance, eth_getTransactionCount: '0x2',
      eth_feeHistory: { oldestBlock: '0x1', baseFeePerGas: ['0x100000','0x100000','0x100000'],
        gasUsedRatio: [0.5,0.5], reward: Array(2).fill(['0x100000','0x200000','0x300000']) },
    };
    function answer({ id, method, params }) {
      let result = results[method] ?? null;
      if (method === 'eth_sendRawTransaction') {
        raw = params[0];
        result = keccak256(raw);
      }
      if (method === 'eth_getTransactionReceipt' && raw) {
        result = { transactionHash: keccak256(raw), status: '0x1', blockNumber: '0x10',
          gasUsed: '0x5208', effectiveGasPrice: '0x100000', logs: [], transactionIndex: '0x0' };
      }
      return { jsonrpc: '2.0', id, result };
    }
    await route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });
  page.setDefaultTimeout(16000);
  await page.addInitScript(() => {
    if (location.origin === 'http://localhost:3000' && !localStorage.getItem('qd-meta')) {
      localStorage.setItem('qd-meta', JSON.stringify({
        version: 1, state: { customRpc: { sepolia: 'http://localhost:3000/v1/rpc/fixture' } },
      }));
    }
  });
  await page.goto('/onboarding');
  await page.getByRole('link', { name: 'Log in with password' }).click();
  await page.getByRole('link', { name: 'Forgot password? Use your recovery phrase' }).click();
  await page.getByLabel('Word 1', { exact: true }).fill('abandon '.repeat(11) + 'about');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  for (const label of ['New password', 'Confirm password']) {
    await page.getByLabel(label, { exact: true }).fill('Correct-Horse-42');
  }
  await page.getByRole('button', { name: 'Import wallet' }).click();
  await page.getByRole('button', { name: /^(Open wallet|Continue)$/ }).click({ timeout: 45000 });
  await page.getByRole('link', { name: 'Web3' }).first().click();
  await page.getByText('Toggle local test app').click();
  const demo = page.frameLocator('iframe[title="Local test app"]');
  page.once('dialog', dialog => dialog.accept());
  await demo.locator('#connect').click();
  await demo.getByText(/0x9858EfFD/).waitFor();
  page.once('dialog', dialog => dialog.dismiss());
  await demo.locator('#sign').click();
  await demo.getByText('Declined or invalid').waitFor();
  let message;
  page.once('dialog', dialog => {
    message = dialog.message().split('\n').at(-1);
    return dialog.accept();
  });
  await demo.locator('#sign').click();
  await demo.getByText(/0x[0-9a-f]{130}/i).waitFor();
  const signature = JSON.parse(await demo.locator('output').textContent());
  assert.equal(await recoverMessageAddress({ message, signature }), '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  await demo.locator('#recipient').fill(recipient);
  balance = '0x0';
  await demo.locator('#pay').click();
  await page.getByText(/Insufficient Sepolia ETH/).waitFor();
  balance = '0xde0b6b3a7640000';
  chainId = '0x1';
  await demo.locator('#pay').click();
  await page.getByText(/RPC network mismatch/).waitFor();
  chainId = '0xaa36a7';
  assert.equal(raw, undefined);
  page.once('dialog', dialog => dialog.dismiss());
  await demo.locator('#pay').click();
  await page.getByText('Payment declined').waitFor();
  assert.equal(raw, undefined);
  page.once('dialog', dialog => dialog.accept());
  await demo.locator('#pay').click();
  await demo.getByText(/0x[0-9a-f]{64}/i).waitFor();
  const tx = parseTransaction(raw);
  assert.equal(tx.chainId, 11155111);
  assert.equal(tx.to, recipient);
  assert.equal(tx.value, 1000000000000n);
  assert.equal(await recoverTransactionAddress({ serializedTransaction: raw }), '0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
  await demo.locator('#receipt').click();
  await demo.getByText(/"status":"0x1"/).waitFor();
  console.log('Payment rejection, signed transfer and fixture receipt passed.');
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await demo.getByText('Disconnected').waitFor();
  await demo.locator('#sign').click();
  await demo.getByText('Declined or invalid').waitFor();
  assert.equal(page.url().includes('/web3'), true);
  console.log('Connect, reject, sign, revoke and reject after revocation passed.');
} finally {
  await browser.close();
}
