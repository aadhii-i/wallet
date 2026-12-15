import { expect, it } from 'vitest';
import { AccountId, TransactionId, PrivateKey, Transaction } from '@hashgraph/sdk';
import { proto } from '@hiero-ledger/proto';
import { ConfirmationRegistry } from '@qd/wallet-core';
import { estimateEnvelope, htsBytes, validateHts, signedHtsMatches, type HtsIntent } from '../src/hts';

function payload(associate = false) {
  const intent: HtsIntent = {
    kind: 'hedera-hts', network: 'testnet', from: '0.0.123', token: '0.0.777', symbol: 'T',
    recipient: associate ? null : '0.0.456', amount: associate ? '0' : '9007199254740993',
    maxFee: associate ? '500000000' : '10000000', automatic: false, decimals: 6,
    transactionId: TransactionId.generate(new AccountId(123)).toString(),
  };
  return { ...intent, transactionBytes: htsBytes(intent), estimate: '10000' };
}
it.each([true,false])('signs only the canonical reviewed HTS transaction, association=%s', async association => {
  const p = payload(association);
  const tx = validateHts(p);
  const key = PrivateKey.generateECDSA();
  key.signTransaction(tx);
  const signed = tx.toBytes();
  const publicKey = key.publicKey.toStringRaw();
  expect(signedHtsMatches(p, signed, publicKey)).toBe(true);
  expect(signedHtsMatches({ ...p, token: '0.0.778' }, signed, publicKey)).toBe(false);
  expect(signedHtsMatches(p, signed, PrivateKey.generateECDSA().publicKey.toStringRaw())).toBe(false);
  expect(await Transaction.fromBytes(signed).getTransactionHash()).toEqual(await tx.getTransactionHash());
  const env = proto.Transaction.decode(estimateEnvelope(p));
  const body = proto.TransactionBody.decode(proto.SignedTransaction.decode(env.signedTransactionBytes!).bodyBytes!);
  expect(body.transactionFee.toString()).toBe(p.maxFee);
  if (association) {
    expect(body.tokenAssociate?.tokens?.[0]?.tokenNum?.toString()).toBe('777');
    expect(body.cryptoTransfer).toBeFalsy();
  } else {
    const list = body.cryptoTransfer!.tokenTransfers![0]!;
    expect(list.expectedDecimals?.value).toBe(6);
    expect(list.transfers?.map(t => t.amount?.toString()).sort()).toEqual(['-' + p.amount, p.amount]);
    expect(body.cryptoTransfer!.transfers?.accountAmounts).toEqual([]);
  }
});
it('rejects stale, altered or cross-network reviews and repeated confirmation', () => {
  const p = payload();
  for (const change of [{ network: 'mainnet' }, { token:'0.0.999' }, { amount:'-1' }, { amount:'1' },
    { recipient:p.from }, { recipient:'0.0.789' }, { decimals:7 }, { automatic:true }, { maxFee:'500000001' },
    { from:'0.0.999' }, { transactionBytes:p.transactionBytes + 'A' }, { estimate:'10000001' }])
    expect(() => validateHts({ ...p, ...change } as typeof p)).toThrow();
  const expired = { ...p, transactionId: '0.0.123@1600000000.111111111' };
  expect(() => validateHts({ ...expired, transactionBytes: htsBytes(expired) })).toThrow(/expired/);
  const registry = new ConfirmationRegistry();
  expect(() => registry.consume(registry.issue(p), { ...p, symbol: 'FAKE' })).toThrow();
  const ticket = registry.issue(p);
  registry.consume(ticket, p);
  expect(() => registry.consume(ticket, p)).toThrow();
});

it('signs exactly one non-allowance NFT transfer, preserving serials above JS safe integers', () => {
  const nftSerial='9007199254740993';
  const intent={...payload(),amount:'1',decimals:0,nftSerial};
  const p={...intent,transactionBytes:htsBytes(intent)};
  const env=proto.Transaction.decode(estimateEnvelope(p));
  const body=proto.TransactionBody.decode(proto.SignedTransaction.decode(env.signedTransactionBytes!).bodyBytes!);
  const tokens=body.cryptoTransfer!.tokenTransfers!;
  expect(tokens).toHaveLength(1);
  expect(tokens[0]!.transfers).toHaveLength(0);
  const rows=tokens[0]!.nftTransfers!;
  expect(rows).toHaveLength(1);
  expect(rows[0]!.serialNumber!.toString()).toBe(nftSerial);
  expect(rows[0]!.senderAccountID!.accountNum!.toString()).toBe('123');
  expect(rows[0]!.receiverAccountID!.accountNum!.toString()).toBe('456');
  expect(rows[0]!.isApproval).toBe(false);
  const key=PrivateKey.generateECDSA(), tx=validateHts(p);
  key.signTransaction(tx);
  expect(signedHtsMatches(p,tx.toBytes(),key.publicKey.toStringRaw())).toBe(true);
  const registry=new ConfirmationRegistry();
  const ticket=registry.issue(p);
  expect(()=>registry.consume(ticket,{...p,nftSerial:'2'})).toThrow();
  for (const bad of ['0','-1','01','9223372036854775808']) expect(()=>htsBytes({...intent,nftSerial:bad})).toThrow();
  expect(()=>htsBytes({...intent,amount:'2'})).toThrow();
  expect(()=>htsBytes({...payload(true),decimals:0,nftSerial:null})).not.toThrow();
});
