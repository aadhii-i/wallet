import { Transaction, NETWORK, TEST_NETWORK } from '@scure/btc-signer';
import type { BitcoinChain } from '@qd/blockchain';
import { bytesToHex, fromHex } from '@qd/wallet-core';
import type { BitcoinDataSource } from './types';
import { MAX_SPEND_INPUTS } from './validation';

export type SavedBitcoin = { txid: string; raw: string };
type EvidenceSource = Pick<BitcoinDataSource, 'getTransaction' | 'getOutspend' | 'getRawTransaction'>;

function decode({ txid, raw }: SavedBitcoin) {
  if (!/^[a-f0-9]{64}$/.test(txid) || raw.length > 8000000 || !/^(?:[a-fA-F0-9]{2})+$/.test(raw))
    throw Error('Invalid Bitcoin transaction');
  const tx = Transaction.fromRaw(fromHex(raw), { allowUnknownInputs: true, allowUnknownOutputs: true });
  if (tx.id !== txid) throw Error('Bitcoin transaction ID mismatch');
  return tx;
}

export function paymentInputs(payment: SavedBitcoin) {
  const tx = decode(payment);
  if (!tx.inputsLength || tx.inputsLength > MAX_SPEND_INPUTS) throw Error('Unsupported input count');
  const points = Array.from({ length: tx.inputsLength }, (_, i) => {
    const input = tx.getInput(i);
    if (!input.txid || input.index === undefined || !input.finalScriptWitness?.length)
      throw Error('Incomplete saved Bitcoin input');
    return { txid: bytesToHex(input.txid), vout: input.index };
  });
  if (new Set(points.map(p => p.txid + ':' + p.vout)).size !== points.length) throw Error('Duplicate input');
  return points;
}

export type PaymentState =
  | { state: 'pending' | 'confirmed' | 'unseen' | 'unknown' | 'dropped' | 'failed' }
  | { state: 'conflict' | 'replaced'; spender: string; confirmations: number };

/** Re-read every input against live owned UTXOs and its previous transaction before manual retry. */
export async function retryReview(source: BitcoinDataSource, chain: BitcoinChain, payment: SavedBitcoin,
  addresses: readonly string[], reserved: ReadonlySet<string>) {
  if (source.chain !== chain || !source.getRawTransaction) throw Error('Wrong network or previous outputs unavailable');
  const tx = decode(payment);
  const points = paymentInputs(payment);
  if (tx.outputsLength < 1 || tx.outputsLength > 2 || points.some(p => !reserved.has(p.txid + ':' + p.vout)))
    throw Error('Saved transaction is not reserved');
  const network = chain === 'mainnet' ? NETWORK : TEST_NETWORK;
  const to = tx.getOutputAddress(0, network);
  const amount = tx.getOutput(0).amount;
  const change = tx.outputsLength === 2 ? tx.getOutput(1).amount : 0n;
  if (!to || !amount || change === undefined || (tx.outputsLength === 2 &&
      !addresses.slice(1).includes(tx.getOutputAddress(1, network) ?? ''))) throw Error('Unrecognized saved output');
  let fee = -amount - change;
  const owned = new Set(addresses);
  const listings = new Map<string, Awaited<ReturnType<BitcoinDataSource['getUtxos']>>>();
  for (const point of points) {
    const prev = decode({ txid: point.txid, raw: await source.getRawTransaction(point.txid) });
    const address = prev.getOutputAddress(point.vout, network);
    if (!address || !owned.has(address)) throw Error('Saved input is not owned by this account');
    if (!listings.has(address)) listings.set(address, await source.getUtxos(address));
    const matches = listings.get(address)!.filter(u => u.txid === point.txid && u.vout === point.vout);
    const coin = matches[0];
    const output = prev.getOutput(point.vout);
    if (!coin || matches.length !== 1 || !Number.isSafeInteger(coin.confirmations) || coin.confirmations < 1 ||
        coin.value !== output.amount || !output.script || bytesToHex(output.script) !== coin.scriptPubKey)
      throw Error('Saved input is unavailable');
    fee += coin.value;
  }
  if (fee < 0n) throw Error('Invalid fee');
  return { to, amount, fee, change };
}

/** A lookup miss alone never establishes eviction. Verify a candidate by hash and exact input. */
export async function inspectPayment(source: EvidenceSource, payment: SavedBitcoin): Promise<PaymentState> {
  const points = paymentInputs(payment);
  const current = await source.getTransaction(payment.txid);
  if (current && current.hash.toLowerCase() !== payment.txid) throw Error('Wrong transaction lookup');
  if (current?.status === 'confirmed' && current.confirmations > 0) return { state: 'confirmed' };
  if (current?.status === 'pending') return { state: 'pending' };
  if (!source.getOutspend || !source.getRawTransaction) return { state: 'unknown' };
  let ambiguous = false;
  for (const point of points) {
    const hint = await source.getOutspend(point.txid, point.vout);
    if (hint.spent === false) continue;
    if (hint.spent !== true || !/^[0-9a-f]{64}$/.test(hint.txid) ||
        !Number.isSafeInteger(hint.vin) || hint.vin < 0) throw Error('Invalid outspend');
    if (hint.txid === payment.txid) { ambiguous = true; continue; }
    const [raw, lookup] = await Promise.all([source.getRawTransaction(hint.txid), source.getTransaction(hint.txid)]);
    const tx = decode({ txid: hint.txid, raw });
    const input = tx.getInput(hint.vin);
    if (!input.txid || bytesToHex(input.txid) !== point.txid || input.index !== point.vout)
      throw Error('Spender does not consume the saved outpoint');
    if (!lookup || lookup.hash.toLowerCase() !== hint.txid || !Number.isSafeInteger(lookup.confirmations) ||
        lookup.confirmations < 0 || !['pending','confirmed'].includes(lookup.status)) {
      ambiguous = true;
      continue;
    }
    return { state: lookup.status === 'confirmed' && lookup.confirmations > 0 ? 'replaced' : 'conflict',
      spender: hint.txid, confirmations: lookup.confirmations };
  }
  if (ambiguous) return { state: 'unknown' };
  if (current?.status === 'failed' || current?.status === 'dropped') return { state: current.status };
  return { state: current ? 'unknown' : 'unseen' };
}
