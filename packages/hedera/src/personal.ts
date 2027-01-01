/** Individual HBAR signing boundary. No RPC calls and no private key storage. */
import {
  AccountId,
  AccountCreateTransaction,
  Hbar,
  PublicKey,
  Transaction,
  TransferTransaction,
} from '@hashgraph/sdk';
import { proto } from '@hiero-ledger/proto';
import { base64 } from '@scure/base';
import { bytesToHex, type SigningPayload } from '@qd/wallet-core';
import { hederaRecipientId } from './alias';

type PersonalPayload = Extract<
  SigningPayload,
  { kind: 'hedera-transfer' | 'hedera-account-create' }
>;
export function personalHederaMemo(network: 'mainnet' | 'testnet') {
  return `QDWallet Individual ${network} v1`;
}
function body(bytes: Uint8Array): Uint8Array {
  if (bytes.length > 32768) throw new Error('Hedera transaction is oversized');
  const list = proto.TransactionList.decode(bytes);
  if (
    list.transactionList.length !== 1 ||
    bytesToHex(proto.TransactionList.encode(list).finish()) !== bytesToHex(bytes)
  )
    throw new Error('Unsupported Hedera envelope');
  const tx = list.transactionList[0]!;
  if (!tx.signedTransactionBytes?.length || tx.bodyBytes?.length || tx.sigMap || tx.body)
    throw new Error('Unsupported Hedera envelope');
  const signed = proto.SignedTransaction.decode(tx.signedTransactionBytes);
  if (!signed.bodyBytes?.length || signed.sigMap?.sigPair?.length)
    throw new Error('Expected unsigned Hedera transaction');
  const decoded = proto.TransactionBody.decode(signed.bodyBytes);
  if (bytesToHex(proto.TransactionBody.encode(decoded).finish()) !== bytesToHex(signed.bodyBytes))
    throw new Error('Noncanonical Hedera transaction');
  return signed.bodyBytes;
}
/** Rebuild the entire allowed body from reviewed fields, including fee and network memo. */
export function validatePersonalHederaPayload(
  payload: PersonalPayload,
  walletPublicKey?: string,
): void {
  const network = payload.network ?? 'testnet';
  if (network !== 'mainnet' && network !== 'testnet') throw new Error('Unsupported Hedera network');
  const bytes = base64.decode(payload.transactionBytes),
    original = body(bytes);
  const decoded = Transaction.fromBytes(bytes),
    id = decoded.transactionId;
  if (!id?.accountId) throw new Error('Hedera fee payer is missing');
  let expected: Transaction;
  if (payload.kind === 'hedera-transfer') {
    if (
      !/^[1-9][0-9]*$/.test(payload.amountTinybars) ||
      BigInt(payload.amountTinybars) > 9223372036854775807n ||
      id.accountId.toString() !== payload.fromAccountId
    )
      throw new Error('Invalid Hedera transfer intent');
    expected = new TransferTransaction()
      .addHbarTransfer(
        AccountId.fromString(payload.fromAccountId),
        Hbar.fromTinybars('-' + payload.amountTinybars),
      )
      .addHbarTransfer(
        hederaRecipientId(payload.toAccountId),
        Hbar.fromTinybars(payload.amountTinybars),
      )
      .setMaxTransactionFee(Hbar.fromTinybars('1000000'));
  } else {
    if (
      !walletPublicKey ||
      payload.walletPublicKeyHex !== walletPublicKey ||
      id.accountId.toString() !== payload.payerAccountId
    )
      throw new Error('Hedera account key or payer changed');
    const initial = payload.initialBalanceTinybars ?? '0';
    if (
      !/^(0|[1-9][0-9]*)$/.test(initial) ||
      BigInt(initial) > 9223372036854775807n ||
      (network === 'mainnet' && initial !== '0')
    )
      throw new Error('Unsupported Hedera account creation funding');
    expected = new AccountCreateTransaction()
      .setKey(PublicKey.fromString(walletPublicKey))
      .setInitialBalance(Hbar.fromTinybars(initial))
      .setMaxTransactionFee(Hbar.fromTinybars('100000000'));
  }
  expected
    .setTransactionId(id)
    .setNodeAccountIds([new AccountId(3)])
    .setTransactionMemo(personalHederaMemo(network))
    .freeze();
  if (bytesToHex(original) !== bytesToHex(body(expected.toBytes())))
    throw new Error('Hedera transaction differs from the reviewed payment');
}
