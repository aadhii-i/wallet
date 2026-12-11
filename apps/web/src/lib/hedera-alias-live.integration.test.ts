import { AccountId, Client, Hbar, PrivateKey, Transaction, TransferTransaction } from '@hashgraph/sdk';
import { hederaEvmAlias, hederaRecipientId, validatePersonalHederaPayload } from '@qd/hedera';
import { generateMnemonic, HDKeyring } from '@qd/wallet-core';
import { expect, it, vi } from 'vitest';
import { discoverHederaAlias, hederaMirror } from './hedera-network';
import { buildAndSubmitHbarTransfer } from './hedera-transfer';
import { vault } from './vault-client';

it.skipIf(process.env.HEDERA_ALIAS_LIVE !== '1')('funds and completes a fresh disposable Hedera testnet alias', async () => {
  const payerId = process.env.HEDERA_PAYER_ID ?? '';
  const rawKey = (process.env.HEDERA_PAYER_KEY ?? '').replace(/^0x/i, '');
  if (!/^0\.0\.[1-9]\d*$/.test(payerId) || !/^[a-f0-9]{64}$/i.test(rawKey))
    throw new Error('Set disposable testnet payer credentials through the local test environment.');
  const payerKey = PrivateKey.fromStringECDSA(rawKey);
  const account = await fetch(`${hederaMirror('testnet')}/accounts/${payerId}`, { redirect: 'error' });
  if (!account.ok || (await account.json()).key?.key !== payerKey.publicKey.toStringRaw())
    throw new Error('Disposable payer identity could not be verified on Hedera testnet.');
  const phrase = generateMnemonic();
  const wallet = await HDKeyring.fromMnemonic(phrase);
  const publicKey = wallet.hederaPublicKey(0);
  const alias = hederaEvmAlias(publicKey);
  expect(await discoverHederaAlias('testnet', publicKey)).toBeNull();
  const client = Client.forTestnet().setOperator(AccountId.fromString(payerId), payerKey);
  const waitFor = async (state: 'hollow' | 'active') => {
    for (let attempt = 0; attempt < 25; attempt++) {
      const found = await discoverHederaAlias('testnet', publicKey);
      if (found?.state === state) return found;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error(`Testnet mirror did not report the ${state} state.`);
  };
  try {
    const funding = await new TransferTransaction()
      .addHbarTransfer(payerId, new Hbar(-1))
      .addHbarTransfer(hederaRecipientId(alias), new Hbar(1))
      .setMaxTransactionFee(new Hbar(2))
      .execute(client);
    console.log('Testnet funding transaction', funding.transactionId.toString());
    expect((await funding.getReceipt(client)).status.toString()).toBe('SUCCESS');
    const funded = await waitFor('hollow');
    const recovered = await HDKeyring.fromMnemonic(phrase);
    expect(recovered.hederaPublicKey(0)).toBe(publicKey);
    // Run the normal transfer helper and the same SDK signing code as the unlocked worker.
    const handler = vi.spyOn(vault, 'call').mockImplementation(async (op, params) => {
      if (op === 'hederaPublicKey') return { publicKey } as never;
      if (op === 'issueConfirmation') return {} as never;
      if (op !== 'sign') throw new Error('Unexpected vault operation in test');
      const { account, payload } = params as { account: { hdIndex: number }; payload: Parameters<typeof validatePersonalHederaPayload>[0] };
      validatePersonalHederaPayload(payload);
      const tx = Transaction.fromBytes(Buffer.from(payload.transactionBytes, 'base64'));
      recovered.withHederaPrivateKey(account.hdIndex, key => PrivateKey.fromBytesECDSA(key).signTransaction(tx));
      return { kind: 'hedera-transfer', signedBytes: Buffer.from(tx.toBytes()).toString('base64') } as never;
    });
    try {
      const outgoing = await buildAndSubmitHbarTransfer({
        network: 'testnet', fromAccountId: funded.accountId, toAccountId: payerId,
        amountTinybars: 10_000_000n, hdIndex: 0, accountApiId: 'disposable-test', aliasAccount: true,
      });
      console.log('Testnet outgoing transaction', outgoing.transactionId);
      expect(outgoing.status).toBe('SUCCESS');
      expect((await waitFor('active')).accountId).toBe(funded.accountId);
      expect(await discoverHederaAlias('mainnet', publicKey)).toBeNull();
    } finally {
      handler.mockRestore();
    }
  } finally {
    client.close();
  }
}, 90_000);
