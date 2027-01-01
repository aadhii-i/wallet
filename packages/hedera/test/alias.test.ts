import { AccountId, Hbar, PrivateKey, TransactionId, TransferTransaction } from '@hashgraph/sdk';
import { proto } from '@hiero-ledger/proto';
import { HDKeyring } from '@qd/wallet-core';
import { expect, it } from 'vitest';
import { hederaEvmAlias, hederaRecipientId, verifyHederaAliasAccount } from '../src/alias';

it('restores the same receive alias from the existing derivation and signs a self-paid first transfer with the full key', async () => {
  const phrase = 'test test test test test test test test test test test junk';
  const wallet = await HDKeyring.fromMnemonic(phrase);
  const recovered = await HDKeyring.fromMnemonic(phrase);
  const index = 2;
  const publicKey = wallet.hederaPublicKey(index);
  const alias = hederaEvmAlias(publicKey);
  expect(hederaEvmAlias(recovered.hederaPublicKey(index))).toBe(alias);
  expect(hederaEvmAlias(wallet.hederaPublicKey(index + 1))).not.toBe(alias);
  expect(hederaRecipientId(alias).toEvmAddress().replace(/^0x/, '')).toBe(alias.slice(2));

  const account = AccountId.fromString('0.0.1234');
  const tx = new TransferTransaction()
    .addHbarTransfer(account, Hbar.fromTinybars(-1))
    .addHbarTransfer(AccountId.fromString('0.0.5678'), Hbar.fromTinybars(1))
    .setTransactionId(TransactionId.generate(account))
    .setNodeAccountIds([new AccountId(3)])
    .freeze();
  recovered.withHederaPrivateKey(index, key => PrivateKey.fromBytesECDSA(key).signTransaction(tx));
  const [wrapper] = proto.TransactionList.decode(tx.toBytes()).transactionList;
  const signed = proto.SignedTransaction.decode(wrapper!.signedTransactionBytes!);
  const signaturePairs = signed.sigMap?.sigPair;
  if (!signaturePairs) throw new Error('Expected a signature map');
  const [signature] = signaturePairs;
  if (!signature?.pubKeyPrefix) throw new Error('Expected a signature with a public key prefix');
  expect(Buffer.from(signature.pubKeyPrefix).toString('hex')).toBe(publicKey);
  expect(signature.ECDSASecp256k1).toHaveLength(64);
});

it('accepts a funded hollow account and its completed key and rejects unrelated or deleted identities', () => {
  const publicKey = PrivateKey.generateECDSA().publicKey.toStringRaw();
  const row = { account: '0.0.1234', evm_address: hederaEvmAlias(publicKey), deleted: false, key: null };
  expect(verifyHederaAliasAccount(row, publicKey)).toEqual({ accountId: row.account, state: 'hollow' });
  expect(verifyHederaAliasAccount({
    ...row, key: { _type: 'ECDSA_SECP256K1', key: publicKey },
  }, publicKey).state).toBe('active');
  expect(() => verifyHederaAliasAccount({ ...row, deleted: true }, publicKey)).toThrow(/alias/);
  expect(() => verifyHederaAliasAccount({ ...row, evm_address: '0x' + '00'.repeat(20) }, publicKey)).toThrow(/alias/);
  expect(() => verifyHederaAliasAccount({
    ...row, key: { _type: 'ECDSA_SECP256K1', key: PrivateKey.generateECDSA().publicKey.toStringRaw() },
  }, publicKey)).toThrow(/different key/);
});
