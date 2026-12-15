import { AccountId, Hbar, NftId, TokenAssociateTransaction, TransactionId, TransferTransaction } from '@hashgraph/sdk';
import { proto } from '@hiero-ledger/proto';
import { base64 } from '@scure/base';
import { bytesToHex } from '@qd/wallet-core';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import type { SigningPayload } from '@qd/wallet-core';

export type HtsPayload = Extract<SigningPayload, { kind: 'hedera-hts' }>;
export type HtsIntent = Omit<HtsPayload, 'transactionBytes' | 'estimate'>;

export function entity(value: unknown): string {
  if (typeof value !== 'string' || !/^0\.0\.[1-9]\d{0,18}$/.test(value) ||
      BigInt(value.slice(4)) > 9223372036854775807n) throw Error('Invalid Hedera ID');
  return value;
}

export function htsFeeCap(association: boolean) {
  return association ? '500000000' : '10000000';
}

export function buildHts(p: HtsIntent) {
  if (p.kind !== 'hedera-hts' || p.network !== 'testnet' || typeof p.automatic !== 'boolean' ||
      !Number.isInteger(p.decimals) || p.decimals < 0 || p.decimals > 36 ||
      p.maxFee !== htsFeeCap(p.recipient === null || p.automatic)) throw Error('Invalid HTS policy');
  const payer = entity(p.from);
  const token = entity(p.token);
  if (p.nftSerial !== undefined && (p.decimals !== 0 || (p.recipient === null
    ? p.nftSerial !== null
    : typeof p.nftSerial !== 'string' || !/^[1-9]\d{0,18}$/.test(p.nftSerial) ||
      BigInt(p.nftSerial) > 9223372036854775807n || p.amount !== '1'))) throw Error('Invalid NFT serial or quantity');
  const id = TransactionId.fromString(p.transactionId);
  if (!id.validStart || id.accountId?.toString() !== payer || id.scheduled || id.nonce ||
      !/^0\.0\.\d+@\d{10}\.\d{9}$/.test(p.transactionId) || id.toString() !== p.transactionId)
    throw Error('Invalid HTS transaction ID');
  let tx;
  if (p.recipient === null) {
    if (p.amount !== '0' || p.automatic) throw Error('Invalid association');
    tx = new TokenAssociateTransaction().setAccountId(payer).setTokenIds([token]);
  } else {
    if (entity(p.recipient) === payer || typeof p.amount !== 'string' ||
        !/^[1-9]\d{0,18}$/.test(p.amount) || BigInt(p.amount) > 9223372036854775807n)
      throw Error('Invalid token amount or recipient');
    tx = p.nftSerial ? new TransferTransaction().addNftTransfer(NftId.fromString(token + '/' + p.nftSerial), payer, p.recipient) : new TransferTransaction()
      .addTokenTransferWithDecimals(token, payer, -BigInt(p.amount), p.decimals)
      .addTokenTransferWithDecimals(token, p.recipient, BigInt(p.amount), p.decimals);
  }
  return tx.setNodeAccountIds([new AccountId(3)]).setTransactionId(id)
    .setTransactionMemo('Chamelo individual HTS testnet v1')
    .setMaxTransactionFee(Hbar.fromTinybars(p.maxFee)).setRegenerateTransactionId(false).freeze();
}

export function htsBytes(p: HtsIntent) {
  return base64.encode(buildHts(p).toBytes());
}

export function estimateEnvelope(p: HtsIntent) {
  const list = proto.TransactionList.decode(buildHts(p).toBytes());
  return Uint8Array.from(proto.Transaction.encode(list.transactionList[0]!).finish());
}

export function validateHts(p: HtsPayload) {
  const tx = buildHts(p);
  const age = Date.now() - Number(tx.transactionId!.validStart!.seconds.toString()) * 1000;
  if (age < -1000 || age > 60000 || typeof p.estimate !== 'string' || !/^[1-9]\d{0,9}$/.test(p.estimate) ||
      BigInt(p.estimate) > BigInt(p.maxFee) || base64.encode(tx.toBytes()) !== p.transactionBytes)
    throw Error('HTS review expired or transaction changed');
  return tx;
}

export function signedHtsMatches(p: HtsPayload, signed: Uint8Array, publicKey: string) {
  const list = proto.TransactionList.decode(signed).transactionList;
  if (list.length !== 1) return false;
  const envelope = proto.SignedTransaction.decode(list[0]!.signedTransactionBytes!);
  const expected = proto.SignedTransaction.decode(proto.Transaction.decode(estimateEnvelope(p)).signedTransactionBytes!);
  const pair = envelope.sigMap?.sigPair?.[0];
  return envelope.sigMap?.sigPair?.length === 1 && !!pair?.pubKeyPrefix && !!pair.ECDSASecp256k1 &&
    bytesToHex(pair.pubKeyPrefix) === publicKey && base64.encode(envelope.bodyBytes!) === base64.encode(expected.bodyBytes!) &&
    secp256k1.verify(pair.ECDSASecp256k1, keccak_256(expected.bodyBytes!), pair.pubKeyPrefix, { prehash: false, lowS: true });
}
