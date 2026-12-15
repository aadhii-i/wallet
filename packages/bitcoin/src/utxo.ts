import type { BitcoinAddressType } from '@qd/blockchain';
import { WalletError } from '@qd/blockchain';
import { dustLimit, clampFeeRate, estimateVsize } from './fees';
import type { BtcUtxo } from './types';
import { MAX_BITCOIN_SATS, MAX_SPEND_INPUTS, validateUtxos } from './validation';

export interface CoinSelection {
  inputs: BtcUtxo[];
  total: bigint;
  change: bigint;
  fee: bigint;
  vsize: number;
}

/**
 * Largest-first selection. Deterministic and easy to review on the confirmation
 * screen; branch-and-bound would save fees but adds a lot of surface for V1.
 *
 * Change below the dust threshold is dropped into the fee rather than creating
 * an unspendable output.
 */
export function selectCoins(
  utxos: readonly BtcUtxo[],
  target: bigint,
  feeRate: number,
  addressType: BitcoinAddressType,
  recipientType: BitcoinAddressType | 'p2wsh' = 'p2tr',
): CoinSelection {
  if (target <= 0n || target > MAX_BITCOIN_SATS) throw new RangeError('Invalid target amount');
  validateUtxos(utxos);
  const rate = clampFeeRate(feeRate);
  if (target < dustLimit(recipientType)) throw new RangeError('Recipient amount is below dust');
  const sorted = spendableCoins(utxos, rate, addressType);
  const selected: BtcUtxo[] = [];
  let total = 0n;
  for (const utxo of sorted) {
    selected.push(utxo);
    total += utxo.value;
    const vsizeNoChange = estimateVsize(selected.length, addressType, 1, recipientType);
    const feeNoChange = BigInt(Math.ceil(vsizeNoChange * rate));
    if (total < target + feeNoChange) continue;
    const vsizeWithChange = estimateVsize(selected.length, addressType, 2, recipientType);
    const feeWithChange = BigInt(Math.ceil(vsizeWithChange * rate));
    const change = total - target - feeWithChange;
    if (change >= dustLimit(addressType)) {
      return { inputs: selected, total, change, fee: feeWithChange, vsize: vsizeWithChange };
    }
    return { inputs: selected, total, change: 0n, fee: total - target, vsize: vsizeNoChange };
  }
  throw new WalletError({
    code: 'INSUFFICIENT_FUNDS',
    userTitle: 'Not enough Bitcoin',
    userMessage: 'The available balance does not cover this amount plus the network fee.',
    fundsMoved: 'no',
    retryable: false,
  });
}

export function spendableCoins(utxos: readonly BtcUtxo[], rate: number, addressType: BitcoinAddressType) {
  return [...utxos]
    .filter(
      (u) =>
        u.value > BigInt(Math.ceil((addressType === 'p2tr' ? 58 : 69) * rate)) &&
        u.confirmations >= 1 &&
        (!u.coinbase || u.confirmations >= 100),
    )
    .sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1))
    .slice(0, MAX_SPEND_INPUTS);
}

/** Sum of spendable outputs. */
export function totalSats(utxos: readonly BtcUtxo[]): bigint {
  return utxos.reduce((acc, u) => acc + u.value, 0n);
}
