import { describe, expect, it } from 'vitest';
import {
  AccountId,
  AccountCreateTransaction,
  Hbar,
  PublicKey,
  TransactionId,
  TransferTransaction,
} from '@hashgraph/sdk';
import { base64 } from '@scure/base';
import { personalHederaMemo, validatePersonalHederaPayload } from '../src/personal';
import type { SigningPayload } from '@qd/wallet-core';
const curveGeneratorHex = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'; // public curve generator
function transfer(network: 'mainnet' | 'testnet', change?: (tx: TransferTransaction) => void) {
  const tx = new TransferTransaction()
    .addHbarTransfer('0.0.123', Hbar.fromTinybars('-100000000'))
    .addHbarTransfer('0.0.456', Hbar.fromTinybars('100000000'))
    .setNodeAccountIds([new AccountId(3)])
    .setTransactionId(TransactionId.generate(new AccountId(123)))
    .setMaxTransactionFee(Hbar.fromTinybars('1000000'))
    .setTransactionMemo(personalHederaMemo(network));
  change?.(tx);
  tx.freeze();
  return {
    kind: 'hedera-transfer' as const,
    network,
    fromAccountId: '0.0.123',
    toAccountId: '0.0.456',
    amountTinybars: '100000000',
    transactionBytes: base64.encode(tx.toBytes()),
  };
}
describe('individual Hedera signing boundary', () => {
  for (const network of ['mainnet', 'testnet'] as const)
    it(`accepts a reviewed ${network} transfer`, () =>
      expect(() => validatePersonalHederaPayload(transfer(network))).not.toThrow());
  it('rejects a changed recipient, amount, sender or network', () => {
    const p = transfer('mainnet');
    for (const edit of [
      { toAccountId: '0.0.457' },
      { amountTinybars: '200000000' },
      { fromAccountId: '0.0.124' },
      { network: 'testnet' },
    ])
      expect(() =>
        validatePersonalHederaPayload({ ...p, ...edit } as SigningPayload & {
          kind: 'hedera-transfer';
        }),
      ).toThrow();
  });
  it('rejects excessive fees and a different node', () => {
    expect(() =>
      validatePersonalHederaPayload(
        transfer('mainnet', (tx) => tx.setMaxTransactionFee(Hbar.fromTinybars('1000001'))),
      ),
    ).toThrow();
    expect(() =>
      validatePersonalHederaPayload(
        transfer('mainnet', (tx) => tx.setNodeAccountIds([new AccountId(4)])),
      ),
    ).toThrow();
  });
  it('rejects hidden token transfers', () => {
    expect(() =>
      validatePersonalHederaPayload(
        transfer('mainnet', (tx) =>
          tx.addTokenTransfer('0.0.789', '0.0.123', -1).addTokenTransfer('0.0.789', '0.0.456', 1),
        ),
      ),
    ).toThrow();
  });
  it('binds mainnet account creation to the derived key and zero initial funding', () => {
    const tx = new AccountCreateTransaction()
      .setKey(PublicKey.fromString(curveGeneratorHex))
      .setInitialBalance(Hbar.fromTinybars('0'))
      .setTransactionId(TransactionId.generate(new AccountId(123)))
      .setNodeAccountIds([new AccountId(3)])
      .setMaxTransactionFee(Hbar.fromTinybars('100000000'))
      .setTransactionMemo(personalHederaMemo('mainnet'))
      .freeze();
    const p = {
      kind: 'hedera-account-create' as const,
      network: 'mainnet' as const,
      payerAccountId: '0.0.123',
      payerPrivateKeyHex: 'unused-fixture',
      walletHdIndex: 0,
      walletPublicKeyHex: curveGeneratorHex,
      initialBalanceTinybars: '0',
      transactionBytes: base64.encode(tx.toBytes()),
    };
    expect(() => validatePersonalHederaPayload(p, curveGeneratorHex)).not.toThrow();
    expect(() =>
      validatePersonalHederaPayload({ ...p, initialBalanceTinybars: '1' }, curveGeneratorHex),
    ).toThrow();
    expect(() => validatePersonalHederaPayload(p, '02' + '11'.repeat(32))).toThrow();
  });
});
